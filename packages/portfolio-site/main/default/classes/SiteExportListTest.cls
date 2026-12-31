/**
 * @description       : Tests for the list form of SiteExportResource, GET ?calls=<JSON list>. Each
 *                      entry must be the same text the single form answers, a failed call must
 *                      stay with its own entry, and the list must stop before it nears a limit.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/31/2026
 * @Test Class        : [SiteExportListTest]
 **/
@isTest
private class SiteExportListTest {
  private static final String HEADER = 'ResumeController.getHeader';
  private static final String TIMELINE = 'ResumeController.getTimeline';

  @TestSetup
  static void setup() {
    SiteGuestTestSupport.createResumeGraph();
    SiteExportTestSupport.createBuildUser();
  }

  private static User buildUser() {
    return [
      SELECT Id
      FROM User
      WHERE
        Username LIKE :SiteExportTestSupport.BUILD_USERNAME_PREFIX + '%'
        AND Alias = 'sitebld'
      LIMIT 1
    ];
  }

  private static RestResponse listAs(User reader, String calls) {
    System.runAs(reader) {
      return SiteExportTestSupport.getList(calls);
    }
    return null;
  }

  private static List<Object> resultsOf(RestResponse res) {
    Assert.areEqual(
      200,
      res.statusCode,
      'The list answers 200, got ' + res.responseBody.toString()
    );
    Map<String, Object> body = (Map<String, Object>) JSON.deserializeUntyped(
      res.responseBody.toString()
    );
    return (List<Object>) body.get('results');
  }

  private static String entry(String call) {
    return '{"call":"' + call + '"}';
  }

  private static String listOf(List<String> entries) {
    return '[' + String.join(entries, ',') + ']';
  }

  @isTest
  static void shouldAnswerTheSameTextAsTheSingleForm() {
    User reader = buildUser();
    List<String> singles = new List<String>();
    RestResponse res;
    Test.startTest();
    System.runAs(reader) {
      singles.add(
        SiteExportTestSupport.get(HEADER, null).responseBody.toString()
      );
      singles.add(
        SiteExportTestSupport.get(
            'ResumeController.getResume',
            '{"persona":"Architect"}'
          )
          .responseBody.toString()
      );
      singles.add(
        SiteExportTestSupport.get(TIMELINE, null).responseBody.toString()
      );
      res = SiteExportTestSupport.getList(
        listOf(
          new List<String>{
            entry(HEADER),
            '{"call":"ResumeController.getResume","params":{"persona":"Architect"}}',
            entry(TIMELINE)
          }
        )
      );
    }
    Test.stopTest();
    Assert.areEqual(
      '{"results":' + listOf(singles) + '}',
      res.responseBody.toString(),
      'Each entry is the single form answer, in the order asked'
    );
  }

  @isTest
  static void shouldStopBeforeItNearsTheQueryLimit() {
    SiteExportResource.maxQueries = 1;
    Test.startTest();
    List<Object> results = resultsOf(
      listAs(
        buildUser(),
        listOf(new List<String>{ entry(HEADER), entry(TIMELINE) })
      )
    );
    Test.stopTest();
    Assert.areEqual(1, results.size(), 'The second call is left for later');
    Assert.areEqual(
      HEADER,
      ((Map<String, Object>) results[0]).get('call'),
      'The first call always runs'
    );
  }

  @isTest
  static void shouldKeepARefusalWithItsOwnEntry() {
    Test.startTest();
    List<Object> results = resultsOf(
      listAs(
        buildUser(),
        listOf(
          new List<String>{
            entry('ContactFormController.submitContact'),
            entry(HEADER),
            '{"call":"ResumeController.getHeader","params":["persona"]}',
            '{"params":{}}'
          }
        )
      )
    );
    Test.stopTest();
    Assert.areEqual(4, results.size(), 'Every call has an entry');
    for (Integer index : new List<Integer>{ 0, 2, 3 }) {
      Map<String, Object> refused = (Map<String, Object>) results[index];
      Assert.areEqual(
        'NOT_ALLOWED',
        refused.get('error'),
        'Entry ' + index + ' is refused'
      );
      Assert.isFalse(
        refused.containsKey('result'),
        'A refusal carries no data'
      );
    }
    Assert.isTrue(
      ((Map<String, Object>) results[1]).containsKey('result'),
      'The allowed call still answers'
    );
  }

  @isTest
  static void shouldNameAFailedCallInItsEntry() {
    SiteExportResource.throwException = true;
    Test.startTest();
    List<Object> results = resultsOf(
      listAs(buildUser(), listOf(new List<String>{ entry(HEADER) }))
    );
    Test.stopTest();
    Map<String, Object> failed = (Map<String, Object>) results[0];
    Assert.areEqual(HEADER, failed.get('call'), 'The entry names the call');
    Assert.areEqual('CALL_FAILED', failed.get('error'), 'The entry says so');
  }

  private static Integer statusOf(String calls) {
    Test.startTest();
    RestResponse res = listAs(buildUser(), calls);
    Test.stopTest();
    return res.statusCode;
  }

  @isTest
  static void shouldRefuseAnEmptyList() {
    Assert.areEqual(400, statusOf('[]'), 'A list needs a call');
  }

  @isTest
  static void shouldRefuseAValueThatIsNotAList() {
    Assert.areEqual(400, statusOf(entry(HEADER)), 'One object is no list');
  }

  @isTest
  static void shouldRefuseAnItemThatIsNotAnObject() {
    Assert.areEqual(
      400,
      statusOf('["ResumeController.getHeader"]'),
      'A bare name is refused'
    );
  }

  @isTest
  static void shouldRefuseTextThatIsNotJson() {
    Assert.areEqual(400, statusOf('[not json'), 'Bad text is refused');
  }

  @isTest
  static void shouldRefuseAUserWithoutThePermission() {
    User reader = SiteExportTestSupport.createUserWithoutBuildPermission();
    Test.startTest();
    RestResponse res = listAs(
      reader,
      listOf(new List<String>{ entry(HEADER) })
    );
    Test.stopTest();
    Assert.areEqual(403, res.statusCode, 'The list needs the permission too');
  }

  @isTest
  static void shouldRefuseTheSiteGuest() {
    User guest = SiteGuestTestSupport.preparedGuest();
    Test.startTest();
    RestResponse res = listAs(guest, listOf(new List<String>{ entry(HEADER) }));
    Test.stopTest();
    Assert.areEqual(403, res.statusCode, 'The guest never reads the export');
  }
}
