/**
 * @description       : Unit tests for PortfolioAgentProjects: featured projects and case
 *                      studies only, the keyword pick, no client line or contact detail in the
 *                      output, who made each project and whose work it was, the plain area name,
 *                      the links, the headline read the way the project card shows it, the
 *                      empty cases and the shipped query record.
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

  private static Map<String, Object> answer(String keyword) {
    PortfolioAgentProjects.Request request = new PortfolioAgentProjects.Request();
    request.keyword = keyword;
    Test.startTest();
    List<PortfolioAgentProjects.Response> responses = PortfolioAgentProjects.getProjects(
      new List<PortfolioAgentProjects.Request>{ request }
    );
    Test.stopTest();
    return (Map<String, Object>) JSON.deserializeUntyped(
      responses[0].projectsJson
    );
  }

  private static List<Object> projects(String keyword) {
    return (List<Object>) answer(keyword).get('projects');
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
    Assert.areEqual(
      'Business Architecture',
      hub.get('area'),
      'The plain name, with no pillar letter'
    );
  }

  private static Map<String, Object> oneProject(Project__c project) {
    project.Is_Verified__c = true;
    project.Is_Featured__c = true;
    project.Sort_Order__c = 1;
    insert project;
    return (Map<String, Object>) projects(null)[0];
  }

  @IsTest
  static void myOwnProjectSaysICreatedItAndQuotesMe() {
    Map<String, Object> view = oneProject(
      new Project__c(
        Name = 'GlassOps',
        Client_Line__c = 'Personal project · open source',
        My_Part__c = 'I designed and built it end to end.',
        Decision_Line__c = 'Make the release decision a file.',
        Pillar__c = 'F',
        Live_URL__c = 'https://example.com/glassops',
        Repository_URL__c = 'https://example.com/repo'
      )
    );

    Assert.areEqual(
      'Ryan created GlassOps. In his words: "I designed and built it end to end."',
      view.get('whoMadeItLine'),
      'Says who made it, then quotes the record'
    );
    Assert.areEqual(
      PortfolioAgentProjects.OWN_PROJECT,
      view.get('workType'),
      'Own project'
    );
    Assert.areEqual(
      'The decision, in Ryan\'s words: "Make the release decision a file."',
      view.get('decisionLine'),
      'The decision is quoted'
    );
    Assert.areEqual(
      PortfolioAgentProjects.PRODUCT_AREA,
      view.get('area'),
      'A product, not a pillar'
    );
    Assert.areEqual(
      'https://example.com/glassops',
      view.get('pageUrl'),
      'The page that tells the story'
    );
    Assert.areEqual(
      'https://example.com/repo',
      view.get('sourceCodeUrl'),
      'The source code'
    );
  }

  @IsTest
  static void myOwnProjectWithNoPartStillSaysICreatedIt() {
    Map<String, Object> view = oneProject(
      new Project__c(Name = 'Side tool', Client_Line__c = 'Open source')
    );

    Assert.areEqual(
      'Ryan created Side tool.',
      view.get('whoMadeItLine'),
      'No quote without a part'
    );
    Assert.isNull(view.get('decisionLine'), 'No decision, no line');
  }

  @IsTest
  static void clientWorkIsNeverCalledMyOwn() {
    Map<String, Object> view = oneProject(
      new Project__c(
        Name = 'Employer hub',
        Client_Line__c = CLIENT,
        My_Part__c = 'I designed the data model.'
      )
    );

    Assert.areEqual(
      PortfolioAgentProjects.CLIENT_WORK,
      view.get('workType'),
      'Client work'
    );
    Assert.areEqual(
      'This was client work. Ryan\'s part, in his words: "I designed the data model."',
      view.get('whoMadeItLine'),
      'My part, with no claim that I created it all'
    );
    Assert.isFalse(
      JSON.serialize(view).contains(CLIENT),
      'The client line stays out'
    );
  }

  @IsTest
  static void aBlankClientLineClaimsNeither() {
    Map<String, Object> view = oneProject(
      new Project__c(
        Name = 'Letter writer',
        My_Part__c = 'I built the fallback.',
        Live_URL__c = 'http://example.com/plain'
      )
    );

    Assert.areEqual(
      PortfolioAgentProjects.NOT_STATED,
      view.get('workType'),
      'The record does not say, and the agent is told so'
    );
    Assert.areEqual(
      'Ryan\'s part, in his words: "I built the fallback."',
      view.get('whoMadeItLine'),
      'Only the quote'
    );
    Assert.isNull(view.get('pageUrl'), 'Only an https address is passed on');
    Assert.isNull(view.get('area'), 'No pillar, no area');
  }

  @IsTest
  static void whoMadeEachProjectIsReturnedWhateverTheKeyword() {
    insertProjects();
    update new List<Project__c>{
      new Project__c(
        Id = [SELECT Id FROM Project__c WHERE Name = 'Employer hub']
        .Id,
        My_Part__c = 'I designed the data model.'
      )
    };

    Map<String, Object> result = answer('nonprofit');
    List<Object> makers = (List<Object>) result.get('whoMadeEachProject');

    Assert.areEqual(
      new List<String>{ 'Literacy platform choice' },
      names((List<Object>) result.get('projects')),
      'The keyword picks one project'
    );
    Assert.areEqual(
      new List<String>{ 'Literacy platform choice', 'Employer hub' },
      names(makers),
      'Every shown project, never the hidden one'
    );
    Assert.areEqual(
      'This was client work. Ryan\'s part, in his words: "I designed the data model."',
      ((Map<String, Object>) makers[1]).get('whoMadeItLine'),
      'My real words for the project the keyword left out'
    );
    Assert.isFalse(
      JSON.serialize(result).contains(CLIENT),
      'No client line in either list'
    );
  }

  @IsTest
  static void aProjectThatSaysNothingAboutMyPartHasNoLine() {
    Map<String, Object> view = oneProject(
      new Project__c(Name = 'Employer hub', Client_Line__c = CLIENT)
    );

    Assert.isNull(view.get('whoMadeItLine'), 'Nothing to quote');
  }

  @IsTest
  static void myNameInTheKeywordDoesNotMatchEveryProject() {
    insert new List<Project__c>{
      new Project__c(
        Is_Verified__c = true,
        Is_Featured__c = true,
        Name = 'GlassOps',
        Sort_Order__c = 1,
        Client_Line__c = 'Personal project'
      ),
      new Project__c(
        Is_Verified__c = true,
        Is_Featured__c = true,
        Name = 'Letter writer',
        Sort_Order__c = 2,
        Client_Line__c = 'Personal project'
      )
    };

    List<Object> found = projects('Ryan created GlassOps');

    Assert.areEqual(
      new List<String>{ 'GlassOps' },
      names(found),
      'Matched on the record, not on the ready made line'
    );
    Assert.isFalse(
      JSON.serialize(found).contains('searchText'),
      'The search text is not returned'
    );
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

    String output = JSON.serialize(answer(null));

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
