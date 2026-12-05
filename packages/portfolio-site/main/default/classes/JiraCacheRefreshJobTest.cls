/**
 * @description       : Tests for JiraCacheRefreshJob and JiraService.
 *                      @TestSetup, a separate
 *                      transaction, leaves one good roadmap row and a jira breaker with two
 *                      failures, so the next failure is the third and no test writes before its
 *                      callout.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/21/2026
 **/
@IsTest
private class JiraCacheRefreshJobTest {
  private static final String GOOD_KEY = 'SPAP-GOOD';
  private static final String SEARCH_JSON =
    '{"isLast":true,"issues":[' +
    '{"id":"1","key":"SPAP-10","fields":{"summary":"Delivery pillar","updated":"2026-10-21T10:00:00.000+0200",' +
    '"status":{"name":"Backlog","statusCategory":{"key":"new","colorName":"blue-gray"}},' +
    '"issuetype":{"name":"Epic"}}},' +
    '{"id":"2","key":"SPAP-11","fields":{"summary":"Refresh job","updated":"2026-10-21T08:00:00.000+0000",' +
    '"status":{"name":"In Review","statusCategory":{"key":"indeterminate"}},' +
    '"issuetype":{"name":"Story"},"parent":{"key":"SPAP-10"}}}]}';

  /** Answers every request the same way and counts the calls. Null status throws. */
  private class CountingMock implements HttpCalloutMock {
    private final Integer status;
    private final String body;
    public Integer calls = 0;
    public HttpRequest lastRequest;

    CountingMock(Integer status, String body) {
      this.status = status;
      this.body = body;
    }

    public HttpResponse respond(HttpRequest request) {
      calls++;
      lastRequest = request;
      if (status == null) {
        throw new CalloutException('Read timed out');
      }
      HttpResponse response = new HttpResponse();
      response.setStatusCode(status);
      response.setBody(body);
      return response;
    }
  }

  /** Answers each call with the next page, and the last page again after that. */
  private class PagedMock implements HttpCalloutMock {
    private final List<String> bodies;
    public Integer calls = 0;

    PagedMock(List<String> bodies) {
      this.bodies = bodies;
    }

    public HttpResponse respond(HttpRequest request) {
      calls++;
      HttpResponse response = new HttpResponse();
      response.setStatusCode(200);
      response.setBody(bodies[Math.min(calls, bodies.size()) - 1]);
      return response;
    }
  }

  /**
   * Three pages of 100 issues, SPAP-1 the newest. Every summary and epic name is the given
   * text, every status and type the other one. The last page carries no token.
   */
  private static List<String> threePages(String longText, String shortText) {
    List<String> bodies = new List<String>();
    for (Integer p = 0; p < 3; p++) {
      List<Object> issues = new List<Object>();
      for (Integer i = p * 100 + 1; i <= p * 100 + 100; i++) {
        issues.add(
          new Map<String, Object>{
            'key' => 'SPAP-' + i,
            'fields' => new Map<String, Object>{
              'summary' => longText,
              'updated' => '2026-12-05T10:00:00.000+0000',
              'status' => new Map<String, Object>{
                'name' => shortText,
                'statusCategory' => new Map<String, Object>{
                  'key' => 'indeterminate'
                }
              },
              'issuetype' => new Map<String, Object>{ 'name' => shortText },
              'parent' => new Map<String, Object>{
                'key' => 'SPAP-9999',
                'fields' => new Map<String, Object>{ 'summary' => longText }
              }
            }
          }
        );
      }
      Map<String, Object> body = new Map<String, Object>{ 'issues' => issues };
      if (p < 2) {
        body.put('nextPageToken', 'tok-' + (p + 2));
      }
      bodies.add(JSON.serialize(body));
    }
    return bodies;
  }

  private static DeliveryController.RoadmapPayload storedPayload() {
    return (DeliveryController.RoadmapPayload) JSON.deserialize(
      newestRow().JSON_Payload__c,
      DeliveryController.RoadmapPayload.class
    );
  }

  private static Decimal jiraFailures() {
    return [
      SELECT Consecutive_Failures__c
      FROM Circuit_Breaker_State__c
      WHERE Name = :CircuitBreaker.KEY_JIRA
    ]
    .Consecutive_Failures__c;
  }

  /** Runs one refresh over the three pages and checks it stored a row that fits. */
  private static DeliveryController.RoadmapPayload refreshThreePages(
    String longText,
    String shortText
  ) {
    useKey('SPAP');
    Test.setMock(
      HttpCalloutMock.class,
      new PagedMock(threePages(longText, shortText))
    );

    Test.startTest();
    String outcome = JiraCacheRefreshJob.refresh();
    Test.stopTest();

    Assert.areEqual(
      GitHubCacheRefreshJob.OUTCOME_REFRESHED,
      outcome,
      'Stored, not failed'
    );
    Assert.areEqual(2, [SELECT COUNT() FROM Jira_Cache__c], 'One row added');
    Assert.areEqual(0, jiraFailures(), 'No breaker failure counted');
    Integer stored = newestRow().JSON_Payload__c.length();
    Assert.isTrue(
      stored <= JiraCacheRefreshJob.payloadLimit(),
      'The payload fits under the margin: ' + stored
    );
    Assert.isTrue(
      stored <= Jira_Cache__c.JSON_Payload__c.getDescribe().getLength(),
      'The payload fits the field'
    );
    DeliveryController.RoadmapPayload payload = storedPayload();
    Assert.areEqual(300, payload.itemsRead, 'Every issue read is counted');
    Assert.isFalse(payload.moreAvailable, 'The last page had no token');
    for (Integer i = 0; i < payload.items.size(); i++) {
      Assert.areEqual(
        'SPAP-' + (i + 1),
        payload.items[i].key,
        'The newest are the ones kept'
      );
    }
    return payload;
  }

  @TestSetup
  static void setUpGoodRowAndTwoFailures() {
    DeliveryController.RoadmapItem item = new DeliveryController.RoadmapItem();
    item.key = GOOD_KEY;
    item.statusCategory = 'done';
    DeliveryController.RoadmapPayload payload = new DeliveryController.RoadmapPayload();
    payload.schemaVersion = DeliveryController.SCHEMA_VERSION;
    payload.items = new List<DeliveryController.RoadmapItem>{ item };
    Jira_Cache__c row = new Jira_Cache__c(
      JSON_Payload__c = JSON.serialize(payload)
    );
    insert row;
    Test.setCreatedDate(row.Id, Datetime.now().addMinutes(-20));
    insert new Circuit_Breaker_State__c(
      Name = CircuitBreaker.KEY_JIRA,
      Consecutive_Failures__c = 2
    );
  }

  private static void useKey(String projectKey) {
    JiraCacheRefreshJob.configOverridden = true;
    JiraCacheRefreshJob.configOverride = new Portfolio_Config__mdt(
      Jira_Project_Key__c = projectKey
    );
  }

  private static Jira_Cache__c newestRow() {
    return [
      SELECT JSON_Payload__c
      FROM Jira_Cache__c
      ORDER BY CreatedDate DESC, Id DESC
      LIMIT 1
    ];
  }

  @IsTest
  static void shouldInsertDtoPayloadWhenJiraAnswers() {
    useKey('SPAP');
    CountingMock mock = new CountingMock(200, SEARCH_JSON);
    Test.setMock(HttpCalloutMock.class, mock);

    Test.startTest();
    String outcome = JiraCacheRefreshJob.refresh();
    Test.stopTest();

    Assert.areEqual(
      GitHubCacheRefreshJob.OUTCOME_REFRESHED,
      outcome,
      'Outcome'
    );
    Assert.areEqual(2, [SELECT COUNT() FROM Jira_Cache__c], 'One row added');
    Assert.areEqual(
      'callout:Jira_API/rest/api/3/search/jql',
      mock.lastRequest.getEndpoint(),
      'The search/jql endpoint'
    );
    Assert.areEqual('POST', mock.lastRequest.getMethod(), 'POST');
    Map<String, Object> body = (Map<String, Object>) JSON.deserializeUntyped(
      mock.lastRequest.getBody()
    );
    Assert.areEqual(
      'project = SPAP AND labels = "portfolio-roadmap" ORDER BY updated DESC',
      body.get('jql'),
      'The roadmap JQL'
    );
    Assert.areEqual(100, body.get('maxResults'), 'maxResults');
    Assert.areEqual(
      new List<Object>{ 'summary', 'status', 'issuetype', 'parent', 'updated' },
      (List<Object>) body.get('fields'),
      'Fields'
    );

    DeliveryController.RoadmapPayload payload = (DeliveryController.RoadmapPayload) JSON.deserialize(
      newestRow().JSON_Payload__c,
      DeliveryController.RoadmapPayload.class
    );
    Assert.areEqual(1, payload.schemaVersion, 'schemaVersion 1');
    Assert.areEqual(2, payload.items.size(), 'Both issues');
    DeliveryController.RoadmapItem epic = payload.items[0];
    Assert.areEqual('SPAP-10', epic.key, 'key');
    Assert.areEqual('Delivery pillar', epic.summary, 'summary');
    Assert.areEqual('Backlog', epic.status, 'status name');
    Assert.areEqual('new', epic.statusCategory, 'statusCategory key');
    Assert.areEqual('Epic', epic.type, 'type');
    Assert.isNull(epic.epicKey, 'An epic has no parent');
    Assert.areEqual(
      Datetime.newInstanceGmt(2026, 10, 21, 8, 0, 0),
      epic.updatedAt,
      'Jira offset applied'
    );
    Assert.areEqual('SPAP-10', payload.items[1].epicKey, 'Parent key');
    Assert.areEqual(
      'indeterminate',
      payload.items[1].statusCategory,
      'Category'
    );
  }

  @IsTest
  static void shouldResetBreakerWhenRefreshSucceeds() {
    useKey('SPAP');
    Test.setMock(HttpCalloutMock.class, new CountingMock(200, SEARCH_JSON));

    Test.startTest();
    JiraCacheRefreshJob.refresh();
    Test.stopTest();

    Assert.areEqual(
      0,
      [
        SELECT Consecutive_Failures__c
        FROM Circuit_Breaker_State__c
        WHERE Name = 'jira'
      ]
      .Consecutive_Failures__c,
      'A success resets the two earlier failures'
    );
    Assert.areEqual(
      DeliveryController.STATUS_FRESH,
      DeliveryController.getRoadmap(null).status,
      'Fresh roadmap served'
    );
  }

  @IsTest
  static void shouldUseSpapWhenProjectKeyBlank() {
    useKey(null);
    CountingMock mock = new CountingMock(200, SEARCH_JSON);
    Test.setMock(HttpCalloutMock.class, mock);

    Test.startTest();
    JiraCacheRefreshJob.refresh();
    Test.stopTest();

    Assert.isTrue(
      mock.lastRequest.getBody().contains('project = SPAP AND'),
      'Default project SPAP'
    );
  }

  @IsTest
  static void shouldUseConfiguredKeyWhenSet() {
    Assert.areEqual(
      'ABC',
      JiraService.projectKey(
        new Portfolio_Config__mdt(Jira_Project_Key__c = ' ABC ')
      ),
      'Configured key, trimmed'
    );
    Assert.areEqual(
      'SPAP',
      JiraService.projectKey(null),
      'No record means SPAP'
    );
  }

  @IsTest
  static void shouldInsertNothingAndOpenCircuitWhenThirdFailure() {
    useKey('SPAP');
    CountingMock mock = new CountingMock(500, 'error');
    Test.setMock(HttpCalloutMock.class, mock);

    Test.startTest();
    String outcome = JiraCacheRefreshJob.refresh();
    Test.stopTest();

    Assert.areEqual(GitHubCacheRefreshJob.OUTCOME_FAILED, outcome, 'Outcome');
    Assert.areEqual(1, mock.calls, 'The call was made');
    Assert.areEqual(1, [SELECT COUNT() FROM Jira_Cache__c], 'Nothing inserted');
    Assert.isTrue(
      newestRow().JSON_Payload__c.contains(GOOD_KEY),
      'Good row kept'
    );
    Assert.isTrue(
      CircuitBreaker.isOpen(CircuitBreaker.KEY_JIRA),
      'The third failure in a row opens the circuit'
    );
    DeliveryController.RoadmapFeed feed = DeliveryController.getRoadmap(null);
    Assert.areEqual(
      DeliveryController.STATUS_DEGRADED,
      feed.status,
      'Degraded'
    );
    Assert.areEqual(GOOD_KEY, feed.items[0].key, 'Last good roadmap served');
  }

  @IsTest
  static void shouldSkipJiraForThirtyMinutesWhenCircuitOpen() {
    useKey('SPAP');
    CountingMock mock = new CountingMock(200, SEARCH_JSON);
    Test.setMock(HttpCalloutMock.class, mock);
    Datetime opened = Datetime.now();
    CircuitBreaker.nowOverride = opened;
    CircuitBreaker.recordFailure(CircuitBreaker.KEY_JIRA);

    CircuitBreaker.nowOverride = opened.addMinutes(29);
    String during = JiraCacheRefreshJob.refresh();
    CircuitBreaker.nowOverride = opened.addMinutes(30);
    Boolean openAfter = CircuitBreaker.isOpen(CircuitBreaker.KEY_JIRA);

    Assert.areEqual(
      GitHubCacheRefreshJob.OUTCOME_OPEN_CIRCUIT,
      during,
      'Skipped'
    );
    Assert.areEqual(0, mock.calls, 'No Jira call while open');
    Assert.isFalse(openAfter, 'Closed again after 30 minutes');
  }

  @IsTest
  static void shouldKeepGoodRowThroughCleanupWhenRefreshFailed() {
    useKey('SPAP');
    Test.setMock(HttpCalloutMock.class, new CountingMock(503, 'down'));
    String outcome = JiraCacheRefreshJob.refresh();
    // Age the only good row past the 30 minute limit, after the callout.
    Jira_Cache__c good = [SELECT Id FROM Jira_Cache__c];
    Test.setCreatedDate(good.Id, Datetime.now().addHours(-3));
    CacheCleanupSettings.testOverrideEnabled = true;

    Test.startTest();
    Database.executeBatch(new JiraCacheCleanupBatch(), 200);
    Test.stopTest();

    Assert.areEqual(
      GitHubCacheRefreshJob.OUTCOME_FAILED,
      outcome,
      'Refresh failed'
    );
    Assert.areEqual(1, [SELECT COUNT() FROM Jira_Cache__c], 'Row survived');
    DeliveryController.RoadmapFeed feed = DeliveryController.getRoadmap(null);
    Assert.areEqual(GOOD_KEY, feed.items[0].key, 'Last good roadmap served');
    Assert.areEqual(
      DeliveryController.STATUS_DEGRADED,
      feed.status,
      'Third failure opened the breaker, so the page says degraded'
    );
  }

  @IsTest
  static void shouldInsertNothingWhenCalloutThrows() {
    useKey('SPAP');
    Test.setMock(HttpCalloutMock.class, new CountingMock(null, null));

    Test.startTest();
    String outcome = JiraCacheRefreshJob.refresh();
    Test.stopTest();

    Assert.areEqual(GitHubCacheRefreshJob.OUTCOME_FAILED, outcome, 'Outcome');
    Assert.areEqual(1, [SELECT COUNT() FROM Jira_Cache__c], 'Nothing inserted');
  }

  @IsTest
  static void shouldInsertNothingWhenBodyHasNoIssues() {
    useKey('SPAP');
    Test.setMock(HttpCalloutMock.class, new CountingMock(200, '[]'));

    Test.startTest();
    String outcome = JiraCacheRefreshJob.refresh();
    Test.stopTest();

    Assert.areEqual(GitHubCacheRefreshJob.OUTCOME_FAILED, outcome, 'Outcome');
    Assert.areEqual(1, [SELECT COUNT() FROM Jira_Cache__c], 'Nothing inserted');
  }

  @IsTest
  static void shouldInsertNothingWhenBodyIsNotJson() {
    useKey('SPAP');
    Test.setMock(HttpCalloutMock.class, new CountingMock(200, '<html>'));

    Test.startTest();
    String outcome = JiraCacheRefreshJob.refresh();
    Test.stopTest();

    Assert.areEqual(GitHubCacheRefreshJob.OUTCOME_FAILED, outcome, 'Outcome');
  }

  @IsTest
  static void shouldNotCallOutWhenProjectKeyInvalid() {
    useKey('SPAP OR 1=1');
    CountingMock mock = new CountingMock(200, SEARCH_JSON);
    Test.setMock(HttpCalloutMock.class, mock);

    Test.startTest();
    String outcome = JiraCacheRefreshJob.refresh();
    Test.stopTest();

    Assert.areEqual(GitHubCacheRefreshJob.OUTCOME_FAILED, outcome, 'Outcome');
    Assert.areEqual(0, mock.calls, 'An unsafe key is never sent');
  }

  @IsTest
  static void shouldLogAndExitWhenNoConfigRecord() {
    JiraCacheRefreshJob.configOverridden = true;
    JiraCacheRefreshJob.configOverride = null;
    CountingMock mock = new CountingMock(200, SEARCH_JSON);
    Test.setMock(HttpCalloutMock.class, mock);

    Test.startTest();
    String outcome = JiraCacheRefreshJob.refresh();
    Test.stopTest();

    Assert.areEqual(
      GitHubCacheRefreshJob.OUTCOME_NO_CONFIG,
      outcome,
      'Outcome'
    );
    Assert.areEqual(0, mock.calls, 'No callout');
    Assert.areEqual(1, [SELECT COUNT() FROM Jira_Cache__c], 'Nothing inserted');
  }

  @IsTest
  static void shouldRefreshWhenRunAsQueueable() {
    useKey('SPAP');
    Test.setMock(HttpCalloutMock.class, new CountingMock(200, SEARCH_JSON));

    Test.startTest();
    System.enqueueJob(new JiraCacheRefreshJob());
    Test.stopTest();

    Assert.areEqual(2, [SELECT COUNT() FROM Jira_Cache__c], 'Row added');
  }

  @IsTest
  static void shouldStoreAllThreeHundredWhenTheIssuesAreAtRealSizes() {
    // About 60 characters a summary and epic name, as the roadmap holds today.
    DeliveryController.RoadmapPayload payload = refreshThreePages(
      'Delivery page numbers that keep counting past their limits.',
      'In Progress'
    );

    Assert.areEqual(300, payload.items.size(), 'All 300 stored');
  }

  @IsTest
  static void shouldKeepTheNewestThatFitWhenSummariesAndEpicNamesAre255() {
    DeliveryController.RoadmapPayload payload = refreshThreePages(
      'x'.repeat(255),
      's'.repeat(60)
    );

    Assert.isTrue(payload.items.size() < 300, 'Cut to fit');
    Assert.isTrue(payload.items.size() > 100, 'Still most of the roadmap');
  }

  @IsTest
  static void shouldFitWhenEveryTextFieldIsEscapedQuotes() {
    // Each quote doubles when serialized, the longest JSON a field can make.
    DeliveryController.RoadmapPayload payload = refreshThreePages(
      '"'.repeat(255),
      '"'.repeat(255)
    );

    Assert.isTrue(payload.items.size() < 300, 'Cut to fit');
    Assert.isTrue(payload.items.size() > 0, 'The newest still kept');
  }

  @IsTest
  static void shouldReadAsBeforeWhenThePayloadHasNoCountFields() {
    // The shape of the row in production today, written before the count fields existed.
    insert new Jira_Cache__c(
      JSON_Payload__c = '{"schemaVersion":1,"items":[{"key":"SPAP-OLD",' +
        '"statusCategory":"done","updatedAt":"2026-12-01T10:00:00.000Z"}]}'
    );

    DeliveryController.RoadmapFeed feed = DeliveryController.getRoadmap(null);

    Assert.areEqual(1, feed.items.size(), 'The items still read');
    Assert.areEqual('SPAP-OLD', feed.items[0].key, 'The newest row is read');
    Assert.isNull(feed.itemsRead, 'No count, no number');
    Assert.isFalse(feed.moreAvailable, 'No flag reads as nothing more');
    Assert.areEqual(
      DeliveryController.STATUS_FRESH,
      feed.status,
      'Status as before'
    );
  }

  @IsTest
  static void shouldPassTheCountsToTheFeedWhenTheRowCarriesThem() {
    refreshThreePages('x'.repeat(255), 's'.repeat(60));

    DeliveryController.RoadmapFeed feed = DeliveryController.getRoadmap(null);

    Assert.areEqual(300, feed.itemsRead, 'Read count passed on');
    Assert.isFalse(feed.moreAvailable, 'Flag passed on');
    Assert.isTrue(feed.items.size() < feed.itemsRead, 'Fewer shown than read');
  }

  @IsTest
  static void shouldLeaveAPayloadThatFitsUntouched() {
    DeliveryController.RoadmapPayload payload = new DeliveryController.RoadmapPayload();
    payload.schemaVersion = DeliveryController.SCHEMA_VERSION;
    payload.items = new List<DeliveryController.RoadmapItem>();
    payload.itemsRead = 0;
    payload.moreAvailable = false;

    Assert.areEqual(
      JSON.serialize(payload),
      JiraCacheRefreshJob.serializeToFit(payload, 1000),
      'Nothing to cut'
    );
  }
}
