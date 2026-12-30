/**
 * @description       : Tests for SiteLetterStep through the letter-step action, as a user holding
 *                      only Portfolio_Site_Edge. They prove who may run a step, that Agentforce
 *                      goes first and Gemini second, that no template or public API call is used,
 *                      and that each step has its own limit.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/29/2026
 * @Test Class        : [SiteLetterStepTest]
 **/
@isTest
private class SiteLetterStepTest {
  private static final String PROMPT = 'Rules, records and a posting.';
  private static final String MODEL_ANSWER = '{"paragraphs":[]}';
  private static final String GEMINI_ANSWER = 'A Gemini answer.';

  /** Stands in for the prompt template: answers, or fails when told to. */
  private class FakeClient implements PromptTemplateClient {
    public List<String> prompts = new List<String>();
    public Boolean fails = false;
    public String generate(String templateName, Map<String, String> inputs) {
      prompts.add(inputs.get(AgentforceService.PROMPT_INPUT));
      if (fails) {
        throw new CalloutException('No access');
      }
      return MODEL_ANSWER;
    }
  }

  /** Answers Gemini with a status and counts any other endpoint. */
  private class GeminiMock implements HttpCalloutMock {
    public Integer geminiCalls = 0;
    public Integer otherCalls = 0;
    public Integer status = 200;
    public HttpResponse respond(HttpRequest req) {
      HttpResponse res = new HttpResponse();
      if (req.getEndpoint().startsWith('callout:Gemini_API/')) {
        geminiCalls++;
      } else {
        otherCalls++;
      }
      res.setStatusCode(status);
      res.setBody(
        '{"candidates":[{"content":{"parts":[{"text":"' +
          GEMINI_ANSWER +
          '"}]},"finishReason":"STOP"}]}'
      );
      return res;
    }
  }

  @TestSetup
  static void setup() {
    SiteActionsTestSupport.createEdgeUser();
    SiteActionsTestSupport.createUserWithoutEdgePermission();
  }

  private static User userWithAlias(String alias) {
    return [
      SELECT Id
      FROM User
      WHERE
        Username LIKE :SiteActionsTestSupport.EDGE_USERNAME_PREFIX + '%'
        AND Alias = :alias
      LIMIT 1
    ];
  }

  private static FakeClient agentforceOn() {
    AgentforceService.configOverridden = true;
    AgentforceService.configOverride = (AI_Provider_Config__mdt) JSON.deserialize(
      '{"DeveloperName":"Agentforce","Enabled__c":true}',
      AI_Provider_Config__mdt.class
    );
    FakeClient client = new FakeClient();
    AgentforceService.clientOverride = client;
    return client;
  }

  private static GeminiMock mockGemini() {
    GeminiMock mock = new GeminiMock();
    Test.setMock(HttpCalloutMock.class, mock);
    return mock;
  }

  private static RestResponse post(String step, String prompt) {
    return SiteActionsTestSupport.call(
      'POST',
      SiteActionsResource.ACTION_LETTER_STEP,
      JSON.serialize(
        new Map<String, String>{ 'step' => step, 'prompt' => prompt }
      ),
      SiteActionsTestSupport.HASH_A,
      null
    );
  }

  private static Map<String, Object> parsed(RestResponse res) {
    return (Map<String, Object>) JSON.deserializeUntyped(
      res.responseBody.toString()
    );
  }

  @isTest
  static void shouldAnswerFromAgentforceInProcessWhenItIsOn() {
    FakeClient client = agentforceOn();
    GeminiMock mock = mockGemini();
    RestResponse res;
    Test.startTest();
    System.runAs(userWithAlias('siteedge')) {
      res = post(SiteLetterStep.STEP_DRAFT, PROMPT);
    }
    Test.stopTest();

    Assert.areEqual(200, res.statusCode, res.responseBody.toString());
    Map<String, Object> result = (Map<String, Object>) parsed(res)
      .get('result');
    Assert.areEqual(MODEL_ANSWER, result.get('content'), 'The model text');
    Assert.areEqual('Agentforce', result.get('provider'), 'Provider');
    Assert.isFalse(result.containsKey('promptShown'), 'No prompt sent back');
    Assert.areEqual(
      new List<String>{ PROMPT },
      client.prompts,
      'The prompt arrives as sent, once'
    );
    Assert.areEqual(
      0,
      mock.geminiCalls + mock.otherCalls,
      'No fallback and no call to the public API'
    );
  }

  @isTest
  static void shouldFallBackToGeminiWhenAgentforceFails() {
    agentforceOn().fails = true;
    GeminiMock mock = mockGemini();
    RestResponse res;
    Test.startTest();
    System.runAs(userWithAlias('siteedge')) {
      res = post(SiteLetterStep.STEP_CHECK, PROMPT);
    }
    Test.stopTest();

    Assert.areEqual(200, res.statusCode, res.responseBody.toString());
    Map<String, Object> result = (Map<String, Object>) parsed(res)
      .get('result');
    Assert.areEqual(GEMINI_ANSWER, result.get('content'), 'Gemini text');
    Assert.areEqual(true, result.get('fallbackOccurred'), 'Fallback shown');
    Assert.areEqual(1, mock.geminiCalls, 'One Gemini call');
    Assert.areEqual(0, mock.otherCalls, 'No call to the public API');
  }

  @isTest
  static void shouldAnswer503AndNoTemplateWhenNoModelAnswers() {
    agentforceOn().fails = true;
    mockGemini().status = 500;
    RestResponse res;
    Test.startTest();
    System.runAs(userWithAlias('siteedge')) {
      res = post(SiteLetterStep.STEP_DRAFT, PROMPT);
    }
    Test.stopTest();

    Assert.areEqual(503, res.statusCode, res.responseBody.toString());
    Assert.areEqual(
      ApiLabController.NO_PROVIDER_MESSAGE,
      parsed(res).get('message'),
      'The message'
    );
  }

  @isTest
  static void shouldRefuseTheActionWhenTheCallerIsNotTheEdgeUser() {
    FakeClient client = agentforceOn();
    RestResponse res;
    System.runAs(userWithAlias('noedge')) {
      res = post(SiteLetterStep.STEP_DRAFT, PROMPT);
    }
    Assert.areEqual(403, res.statusCode, res.responseBody.toString());
    Assert.isTrue(client.prompts.isEmpty(), 'No prompt ran');
  }

  @isTest
  static void shouldRefuseADirectCallWhenTheCallerIsNotTheEdgeUser() {
    FakeClient client = agentforceOn();
    RestContext.request = new RestRequest();
    System.runAs(userWithAlias('noedge')) {
      try {
        SiteLetterStep.run(SiteLetterStep.STEP_DRAFT, PROMPT);
        Assert.fail('A caller without the permission must be refused');
      } catch (SiteActionException e) {
        Assert.areEqual(
          'This step is for the site only.',
          e.getMessage(),
          'The refusal'
        );
      }
    }
    Assert.isTrue(client.prompts.isEmpty(), 'No prompt ran');
  }

  @isTest
  static void shouldAnswer400WhenTheStepIsUnknown() {
    FakeClient client = agentforceOn();
    RestResponse res;
    System.runAs(userWithAlias('siteedge')) {
      res = post('anything', PROMPT);
    }
    Assert.areEqual(400, res.statusCode, res.responseBody.toString());
    Assert.isTrue(client.prompts.isEmpty(), 'No prompt ran');
  }

  @isTest
  static void shouldAnswer400WhenThePromptIsBlank() {
    RestResponse res;
    System.runAs(userWithAlias('siteedge')) {
      res = post(SiteLetterStep.STEP_DRAFT, ' ');
    }
    Assert.areEqual(400, res.statusCode, res.responseBody.toString());
  }

  @isTest
  static void shouldAnswer400WhenThePromptIsTooLong() {
    FakeClient client = agentforceOn();
    RestResponse res;
    System.runAs(userWithAlias('siteedge')) {
      res = post(
        SiteLetterStep.STEP_DRAFT,
        'x'.repeat(SiteLetterStep.MAX_PROMPT_LENGTH + 1)
      );
    }
    Assert.areEqual(400, res.statusCode, res.responseBody.toString());
    Assert.isTrue(client.prompts.isEmpty(), 'No prompt ran');
  }

  @isTest
  static void shouldLimitDraftsAndStillAllowACheckWhenTheMinuteIsUsedUp() {
    // One window for every call, so a slow test cannot split the count over two minutes.
    RateWindowLimiter.nowOverride = Datetime.newInstanceGmt(
      2026,
      12,
      29,
      12,
      0,
      30
    );
    agentforceOn();
    Integer allowed = ApiRequestContext.aiLimitPerMinute();
    RestResponse last;
    RestResponse check;
    Test.startTest();
    System.runAs(userWithAlias('siteedge')) {
      for (Integer i = 0; i < allowed; i++) {
        last = post(SiteLetterStep.STEP_DRAFT, PROMPT);
        Assert.areEqual(200, last.statusCode, 'Draft ' + (i + 1));
      }
      last = post(SiteLetterStep.STEP_DRAFT, PROMPT);
      check = post(SiteLetterStep.STEP_CHECK, PROMPT);
    }
    Test.stopTest();

    Assert.areEqual(429, last.statusCode, last.responseBody.toString());
    Assert.areEqual(200, check.statusCode, check.responseBody.toString());
  }
}
