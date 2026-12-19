/**
 * @description       : Unit tests for PortfolioAgentRepoFacts: the date the copy was read, the
 *                      repository pick, the keyword pick for decisions, the source address on
 *                      every part, contact details removed, and the empty and broken copy
 *                      cases. The tests set their own copy, so none depends on the text of the
 *                      real file.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/19/2026
 **/
@IsTest
private class PortfolioAgentRepoFactsTest {
  private static final String SAMPLE =
    '{"readAt":"2026-01-02","repos":[' +
    '{"name":"acme/alpha-site","url":"https://example.com/alpha","commit":"abc",' +
    '"readAt":"2026-01-02","summary":"Alpha is a sample site. Write to a@b.com.",' +
    '"latestRelease":null,"decisions":[' +
    '{"title":"ADR-1: Pick the static front end","decision":"I chose static pages.","url":"https://example.com/alpha/1"},' +
    '{"title":"ADR-2: Pick the queue","decision":"I chose a plain queue.","url":"https://example.com/alpha/2"}]},' +
    '{"name":"acme/beta-tool","url":"https://example.com/beta","commit":"def",' +
    '"readAt":"2026-01-02","summary":"Beta is a sample tool.",' +
    '"latestRelease":{"tag":"v1.0.0","date":"2026-01-01","url":"https://example.com/beta/v1","notes":"First release."},' +
    '"decisions":[]}]}';

  private static Map<String, Object> facts(String repository, String keyword) {
    PortfolioAgentRepoFacts.Request request = new PortfolioAgentRepoFacts.Request();
    request.repository = repository;
    request.keyword = keyword;
    Test.startTest();
    List<PortfolioAgentRepoFacts.Response> responses = PortfolioAgentRepoFacts.getFacts(
      new List<PortfolioAgentRepoFacts.Request>{ request }
    );
    Test.stopTest();
    return (Map<String, Object>) JSON.deserializeUntyped(
      responses[0].factsJson
    );
  }

  private static List<Object> repositories(Map<String, Object> result) {
    return (List<Object>) result.get('repositories');
  }

  @IsTest
  static void theAnswerSaysWhenTheCopyWasRead() {
    PortfolioAgentRepoFacts.jsonOverride = SAMPLE;

    Map<String, Object> result = facts(null, null);

    Assert.areEqual('2026-01-02', result.get('readAt'), 'The read date');
    Assert.isTrue(
      ((String) result.get('readAtLine')).contains('2026-01-02'),
      'A ready line names the date'
    );
    Assert.areEqual(2, repositories(result).size(), 'Both without a name');
  }

  @IsTest
  static void aRepositoryNameKeepsOnlyThatRepository() {
    PortfolioAgentRepoFacts.jsonOverride = SAMPLE;

    List<Object> found = repositories(facts('BETA', null));

    Assert.areEqual(1, found.size(), 'One repository');
    Map<String, Object> beta = (Map<String, Object>) found[0];
    Assert.areEqual('acme/beta-tool', beta.get('name'), 'The name');
    Assert.areEqual(
      'https://example.com/beta',
      beta.get('sourceUrl'),
      'Source'
    );
  }

  @IsTest
  static void anUnknownNameReturnsBoth() {
    PortfolioAgentRepoFacts.jsonOverride = SAMPLE;

    Assert.areEqual(2, repositories(facts('nothing', null)).size(), 'Both');
  }

  @IsTest
  static void theReleaseCarriesItsSource() {
    PortfolioAgentRepoFacts.jsonOverride = SAMPLE;

    Map<String, Object> beta = (Map<String, Object>) repositories(
      facts('beta', null)
    )[0];
    Map<String, Object> release = (Map<String, Object>) beta.get(
      'latestRelease'
    );

    Assert.areEqual('v1.0.0', release.get('tag'), 'Tag');
    Assert.areEqual('2026-01-01', release.get('releasedOn'), 'Date');
    Assert.areEqual('First release.', release.get('notes'), 'Notes');
    Assert.areEqual(
      'https://example.com/beta/v1',
      release.get('sourceUrl'),
      'Source'
    );
  }

  @IsTest
  static void aKeywordPicksTheMatchingDecisions() {
    PortfolioAgentRepoFacts.jsonOverride = SAMPLE;

    Map<String, Object> alpha = (Map<String, Object>) repositories(
      facts('alpha', 'queue')
    )[0];
    List<Object> decisions = (List<Object>) alpha.get('decisions');

    Assert.areEqual(1, decisions.size(), 'One decision matches');
    Map<String, Object> decision = (Map<String, Object>) decisions[0];
    Assert.areEqual('ADR-2: Pick the queue', decision.get('title'), 'Title');
    Assert.areEqual(
      'https://example.com/alpha/2',
      decision.get('sourceUrl'),
      'Source'
    );
  }

  @IsTest
  static void noKeywordReturnsDecisionsUpToTheLimit() {
    PortfolioAgentRepoFacts.jsonOverride = SAMPLE;

    Map<String, Object> alpha = (Map<String, Object>) repositories(
      facts('alpha', null)
    )[0];

    Assert.areEqual(2, ((List<Object>) alpha.get('decisions')).size(), 'Both');
  }

  @IsTest
  static void decisionsAreCappedPerRepository() {
    List<String> items = new List<String>();
    for (Integer i = 0; i < PortfolioAgentRepoFacts.MAX_DECISIONS + 3; i++) {
      items.add(
        '{"title":"ADR-' +
          i +
          ': Pick","decision":"I chose.","url":"https://example.com/' +
          i +
          '"}'
      );
    }
    PortfolioAgentRepoFacts.jsonOverride =
      '{"readAt":"2026-01-02","repos":[{"name":"acme/gamma","url":"https://example.com/g","decisions":[' +
      String.join(items, ',') +
      ']}]}';

    Map<String, Object> gamma = (Map<String, Object>) repositories(
      facts('gamma', 'pick')
    )[0];

    Assert.areEqual(
      PortfolioAgentRepoFacts.MAX_DECISIONS,
      ((List<Object>) gamma.get('decisions')).size(),
      'The cap holds'
    );
  }

  @IsTest
  static void contactDetailsNeverReachTheAgent() {
    PortfolioAgentRepoFacts.jsonOverride = SAMPLE;

    String raw = facts('alpha', null).toString();

    Assert.isFalse(raw.contains('a@b.com'), 'No email address');
  }

  @IsTest
  static void anAddressThatIsNotHttpsIsDropped() {
    PortfolioAgentRepoFacts.jsonOverride = '{"readAt":"2026-01-02","repos":[{"name":"acme/delta","url":"javascript:alert(1)","decisions":[]}]}';

    Map<String, Object> delta = (Map<String, Object>) repositories(
      facts('delta', null)
    )[0];

    Assert.isNull(delta.get('sourceUrl'), 'No unsafe address');
  }

  @IsTest
  static void aBrokenCopyGivesAnEmptyAnswer() {
    PortfolioAgentRepoFacts.jsonOverride = 'not json';
    Assert.areEqual(0, repositories(facts(null, null)).size(), 'Broken copy');
  }

  @IsTest
  static void aBlankCopyGivesAnEmptyAnswer() {
    PortfolioAgentRepoFacts.jsonOverride = '';
    Assert.areEqual(0, repositories(facts(null, null)).size(), 'Blank copy');
  }

  @IsTest
  static void noRequestsGiveNoResponses() {
    Assert.isTrue(
      PortfolioAgentRepoFacts.getFacts(null).isEmpty(),
      'Null requests'
    );
    Assert.isTrue(
      PortfolioAgentRepoFacts.getFacts(
          new List<PortfolioAgentRepoFacts.Request>()
        )
        .isEmpty(),
      'Empty requests'
    );
  }

  @IsTest
  static void severalRequestsEachGetAnAnswer() {
    PortfolioAgentRepoFacts.jsonOverride = SAMPLE;
    PortfolioAgentRepoFacts.Request first = new PortfolioAgentRepoFacts.Request();
    first.repository = 'alpha';
    PortfolioAgentRepoFacts.Request second = new PortfolioAgentRepoFacts.Request();
    second.repository = 'beta';

    List<PortfolioAgentRepoFacts.Response> responses = PortfolioAgentRepoFacts.getFacts(
      new List<PortfolioAgentRepoFacts.Request>{ first, second }
    );

    Assert.areEqual(2, responses.size(), 'One response each');
    Assert.isTrue(responses[0].factsJson.contains('alpha'), 'First is alpha');
    Assert.isTrue(responses[1].factsJson.contains('beta'), 'Second is beta');
  }

  @IsTest
  static void theRealResourceLoadsWithoutError() {
    // Reads the shipped file when the org holds it. The result is not asserted on its text.
    PortfolioAgentRepoFacts.jsonOverride = null;

    List<PortfolioAgentRepoFacts.Response> responses = PortfolioAgentRepoFacts.getFacts(
      new List<PortfolioAgentRepoFacts.Request>{
        new PortfolioAgentRepoFacts.Request()
      }
    );

    Assert.areEqual(1, responses.size(), 'One response');
    Assert.isNotNull(responses[0].factsJson, 'Some JSON');
  }
}
