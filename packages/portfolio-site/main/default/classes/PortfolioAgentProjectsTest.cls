/**
 * @description       : Unit tests for PortfolioAgentProjects: featured projects and case
 *                      studies only, the keyword pick, no client line or contact detail in the
 *                      output, the headline read the way the project card shows it, the empty
 *                      cases and the shipped query record.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/26/2026
 **/
@IsTest
private class PortfolioAgentProjectsTest {
  private static final String CLIENT = 'Sentinel Client Inc';
  private static final String TESTS_LABEL = 'passing at the last successful deploy, with {coverage}% org-wide coverage';

  private static void insertProjects() {
    insert new List<Project__c>{
      new Project__c(
        Is_Verified__c = true,
        Name = 'Employer hub',
        Is_Featured__c = true,
        Sort_Order__c = 1,
        Status__c = 'Active Development',
        Challenge__c = 'Partners had no front door.',
        Solution__c = 'One portal over Education Cloud.',
        Business_Value__c = 'One view of each partner, call 555-014-2424.',
        Headline_Metric__c = '12',
        Headline_Metric_Label__c = 'objects',
        Date_Completed__c = Date.newInstance(2025, 5, 1),
        Pillar__c = 'A',
        Client_Line__c = CLIENT
      ),
      new Project__c(
        Is_Verified__c = true,
        Name = 'Literacy platform choice',
        Home_Sort__c = 2,
        Sort_Order__c = 2,
        Challenge__c = 'A nonprofit had to pick a platform.',
        Client_Line__c = CLIENT
      ),
      new Project__c(
        Is_Verified__c = true,
        Name = 'Hidden side project',
        Is_Featured__c = false,
        Sort_Order__c = 3
      )
    };
  }

  private static List<Object> projects(String keyword) {
    PortfolioAgentProjects.Request request = new PortfolioAgentProjects.Request();
    request.keyword = keyword;
    Test.startTest();
    List<PortfolioAgentProjects.Response> responses = PortfolioAgentProjects.getProjects(
      new List<PortfolioAgentProjects.Request>{ request }
    );
    Test.stopTest();
    return (List<Object>) JSON.deserializeUntyped(responses[0].projectsJson);
  }

  private static List<String> names(List<Object> result) {
    List<String> found = new List<String>();
    for (Object item : result) {
      found.add((String) ((Map<String, Object>) item).get('name'));
    }
    return found;
  }

  @IsTest
  static void featuredProjectsAndCaseStudiesOnly() {
    insertProjects();

    List<String> found = names(projects(null));

    Assert.areEqual(
      new List<String>{ 'Literacy platform choice', 'Employer hub' },
      found,
      'Case study order first, never the hidden project'
    );
  }

  @IsTest
  static void aProjectCarriesItsStory() {
    insertProjects();

    Map<String, Object> hub = (Map<String, Object>) projects('portal')[0];

    Assert.areEqual('Employer hub', hub.get('name'), 'Matched by keyword');
    Assert.areEqual(
      'Partners had no front door.',
      hub.get('problem'),
      'Problem'
    );
    Assert.areEqual('12 objects', hub.get('headlineMetric'), 'Metric');
    Assert.areEqual('2025', hub.get('year'), 'Year');
    Assert.areEqual('Pillar A: Business Architecture', hub.get('area'), 'Area');
  }

  @IsTest
  static void theBusinessValueComesAsOneReadyLine() {
    insertProjects();

    Map<String, Map<String, Object>> byName = new Map<String, Map<String, Object>>();
    for (Object project : projects(null)) {
      Map<String, Object> view = (Map<String, Object>) project;
      byName.put((String) view.get('name'), view);
    }
    Map<String, Object> hub = byName.get('Employer hub');

    Assert.areEqual(
      'Business value: ' + (String) hub.get('businessValue'),
      (String) hub.get('businessValueLine'),
      'The line is the label and the unchanged business value'
    );
    Assert.isFalse(
      ((String) hub.get('businessValueLine')).contains('555'),
      'The line keeps the redaction'
    );
    Map<String, Object> literacy = byName.get('Literacy platform choice');
    Assert.isNull(
      literacy.get('businessValueLine'),
      'No business value, no line'
    );
  }

  private static void insertTestsProject() {
    insert new Project__c(
      Is_Verified__c = true,
      Name = 'Portfolio platform',
      Is_Featured__c = true,
      Sort_Order__c = 1,
      Headline_Metric__c = '646 Apex tests',
      Headline_Metric_Label__c = TESTS_LABEL,
      Headline_Metric_Source__c = ProjectCardController.SOURCE_APEX_TESTS
    );
  }

  @IsTest
  static void aComputedHeadlineReadsAsTheCardShowsIt() {
    insertTestsProject();
    insert new Pipeline_Run__c(
      Run_Key__c = 'deploy:1',
      Workflow__c = 'deploy',
      Status__c = 'Success',
      Run_Id__c = '1',
      Completed_At__c = Datetime.newInstanceGmt(2026, 12, 1, 12, 0, 0),
      Tests_Run__c = 700,
      Tests_Passed__c = 700,
      Org_Coverage__c = 91.6
    );

    Map<String, Object> platform = (Map<String, Object>) projects(null)[0];

    Assert.areEqual(
      '700 Apex tests passing at the last successful deploy, with 92% org-wide coverage',
      platform.get('headlineMetric'),
      'The live count and the coverage as a whole percent, as on the card'
    );
  }

  @IsTest
  static void anUnfilledTokenNeverReachesTheAgent() {
    insertTestsProject();

    Map<String, Object> platform = (Map<String, Object>) projects(null)[0];

    Assert.areEqual('Portfolio platform', platform.get('name'), 'The project');
    Assert.isNull(
      platform.get('headlineMetric'),
      'No run to fill the label from, so no headline'
    );
    Assert.isFalse(
      JSON.serialize(platform).contains('coverage'),
      'No token in anything the agent reads: ' + JSON.serialize(platform)
    );
  }

  @IsTest
  static void aKeywordWithNoMatchReturnsEveryProject() {
    insertProjects();

    Assert.areEqual(2, projects('quantum').size(), 'All of them');
  }

  @IsTest
  static void noClientOrContactDetailReachesTheAgent() {
    insertProjects();

    String output = JSON.serialize(projects(null));

    Assert.isFalse(output.contains(CLIENT), 'No client line: ' + output);
    Assert.isFalse(output.contains('555'), 'No phone: ' + output);
  }

  @IsTest
  static void atMostSixProjects() {
    List<Project__c> many = new List<Project__c>();
    for (Integer i = 0; i < 9; i++) {
      many.add(
        new Project__c(
          Is_Verified__c = true,
          Name = 'Project ' + i,
          Is_Featured__c = true,
          Sort_Order__c = i
        )
      );
    }
    insert many;

    Assert.areEqual(
      PortfolioAgentProjects.MAX_PROJECTS,
      projects(null).size(),
      'Capped'
    );
  }

  @IsTest
  static void noRequestsGiveNoResponses() {
    Assert.areEqual(0, PortfolioAgentProjects.getProjects(null).size(), 'Null');
  }

  @IsTest
  static void itsQueryRecordShipsEqualToTheDefault() {
    Test.startTest();
    List<String> failures = QueryDefinitions.validateAll();
    Test.stopTest();

    for (String failure : failures) {
      Assert.isFalse(failure.startsWith('PortfolioAgentProjects_'), failure);
    }
    Assert.areEqual(
      1,
      new PortfolioAgentProjects().queryDefaults().size(),
      'One read'
    );
  }
}
