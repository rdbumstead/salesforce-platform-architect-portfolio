/**
 * @description       : Parity for the export calls that read in user mode over rows the site guest
 *                      reaches through a guest sharing rule: testimonials, and the live data
 *                      marker counts such as skills. Rows inserted inside a test do not reach the
 *                      guest through those rules, so like TestimonialGuestAccessTest this class
 *                      reads the org's own rows. The build user reads them through the export,
 *                      the guest reads them directly, and the results must match.
 *                      The skills page and the project gallery read through the UI API GraphQL
 *                      endpoint, which a test cannot call. The GraphQL check reads the same
 *                      objects and fields with sharing applied and unreadable fields stripped,
 *                      once as each user. The build then drops every row that reaches an
 *                      unverified skill or project (web/build/verified.mjs), so the build
 *                      user's rows go through the same drop here, and the two must match.
 *                      Each check runs twice: once as the build user and once as the pull
 *                      request preview reader, which holds Portfolio_Preview_Read in place of
 *                      Portfolio_Guest.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 11/02/2026
 * @Test Class        : [SiteExportTestimonialParityTest]
 **/
// Org data on purpose: guest sharing rules never reach rows a test makes.
@SuppressWarnings('PMD.ApexUnitTestShouldNotUseSeeAllDataTrue')
@isTest(SeeAllData=true)
private class SiteExportTestimonialParityTest {
  /**
   * The rows and fields the skills page and the gallery ask GraphQL for, read with the
   * running user's sharing, then with the fields that user cannot read taken out.
   */
  private with sharing class GraphqlReads {
    private List<SObject> visible(List<SObject> rows) {
      return Security.stripInaccessible(AccessType.READABLE, rows).getRecords();
    }

    private List<Object> all() {
      return new List<Object>{
        visible(
          [
            SELECT
              Id,
              Name,
              Category__c,
              Category_Order__c,
              Display_Name__c,
              Proficiency__c,
              Persona_Tag__c,
              Selection_Priority__c
            FROM Skill__c
            ORDER BY Id
            LIMIT 200
          ]
        ),
        visible(
          [
            SELECT Id, Project__c, Skill__c, Project__r.Name
            FROM Project_Skill__c
            ORDER BY Id
            LIMIT 200
          ]
        ),
        visible(
          [
            SELECT
              Id,
              Experience__c,
              Skill__c,
              Experience__r.Name,
              Experience__r.Start_Date__c,
              Experience__r.End_Date__c,
              Experience__r.Is_Current_Role__c
            FROM Experience_Skill__c
            ORDER BY Id
            LIMIT 200
          ]
        ),
        visible(
          [
            SELECT
              Id,
              Name,
              (
                SELECT
                  Id,
                  Name,
                  Type__c,
                  External_URL__c,
                  Alt_Text__c,
                  Sort_Order__c
                FROM Project_Assets__r
                ORDER BY Sort_Order__c
                LIMIT 50
              )
            FROM Project__c
            WHERE Pillar__c IN ('A', 'B')
            ORDER BY Id
            LIMIT 10
          ]
        )
      };
    }
  }

  private static String graphqlView(User reader) {
    String view;
    System.runAs(reader) {
      view = JSON.serialize(new GraphqlReads().all());
    }
    return view;
  }

  /**
   * The build user's GraphQL rows after the build's verified filter: a row goes when its Id,
   * or a skill or project it points at, is unverified. Assets nested in a dropped project go
   * with it.
   */
  private static String filteredBuildView(User build) {
    List<Object> reads;
    System.runAs(build) {
      reads = new GraphqlReads().all();
    }
    Set<Id> unverified = unverifiedIds();
    List<Object> kept = new List<Object>();
    for (Object read : reads) {
      List<SObject> rows = new List<SObject>();
      for (SObject row : (List<SObject>) read) {
        if (!pointsAtUnverified(row, unverified)) {
          rows.add(row);
        }
      }
      kept.add(rows);
    }
    return JSON.serialize(kept);
  }

  private static Set<Id> unverifiedIds() {
    Set<Id> ids = new Set<Id>();
    for (Skill__c skill : [
      SELECT Id
      FROM Skill__c
      WHERE Is_Verified__c = FALSE
      WITH SYSTEM_MODE
    ]) {
      ids.add(skill.Id);
    }
    for (Project__c project : [
      SELECT Id
      FROM Project__c
      WHERE Is_Verified__c = FALSE
      WITH SYSTEM_MODE
    ]) {
      ids.add(project.Id);
    }
    return ids;
  }

  private static Boolean pointsAtUnverified(SObject row, Set<Id> unverified) {
    for (Object value : row.getPopulatedFieldsAsMap().values()) {
      if (value instanceof Id && unverified.contains((Id) value)) {
        return true;
      }
    }
    return false;
  }

  @isTest
  static void graphqlRowsMatchTheGuest() {
    assertGraphqlRowsMatchTheGuest(SiteExportTestSupport.createBuildUser());
  }

  @isTest
  static void graphqlRowsMatchTheGuestForThePreviewReader() {
    assertGraphqlRowsMatchTheGuest(SiteExportTestSupport.createPreviewUser());
  }

  @isTest
  static void testimonialReadsMatchTheGuest() {
    assertTestimonialReadsMatchTheGuest(
      SiteExportTestSupport.createBuildUser()
    );
  }

  @isTest
  static void testimonialReadsMatchTheGuestForThePreviewReader() {
    assertTestimonialReadsMatchTheGuest(
      SiteExportTestSupport.createPreviewUser()
    );
  }

  @isTest
  static void countsThatIncludeTestimonialsMatchTheGuest() {
    assertCountsMatchTheGuest(SiteExportTestSupport.createBuildUser());
  }

  @isTest
  static void countsThatIncludeTestimonialsMatchTheGuestForThePreviewReader() {
    assertCountsMatchTheGuest(SiteExportTestSupport.createPreviewUser());
  }

  private static void assertGraphqlRowsMatchTheGuest(User build) {
    User guest = SiteGuestTestSupport.preparedGuest();
    Test.startTest();
    String guestView = graphqlView(guest);
    String buildView = filteredBuildView(build);
    Test.stopTest();
    Assert.areEqual(
      guestView,
      buildView,
      'After the verified filter the reader has the same GraphQL rows and fields as the site guest'
    );
    // Two empty reads would match too, so where the org has skills the guest must see some.
    Integer skillsInOrg = [SELECT COUNT() FROM Skill__c WITH SYSTEM_MODE];
    List<Object> reads = (List<Object>) JSON.deserializeUntyped(guestView);
    if (skillsInOrg > 0) {
      Assert.isFalse(
        ((List<Object>) reads[0]).isEmpty(),
        'The guest sees skills when the org has them'
      );
    }
  }

  private static void assertTestimonialReadsMatchTheGuest(User build) {
    Test.startTest();
    SiteExportTestSupport.assertSameAsGuest(
      build,
      'TestimonialController.getApprovedTestimonials',
      new Map<String, Object>()
    );
    SiteExportTestSupport.assertSameAsGuest(
      build,
      'TestimonialController.getHomeTestimonials',
      new Map<String, Object>()
    );
    Test.stopTest();
  }

  private static void assertCountsMatchTheGuest(User build) {
    Test.startTest();
    SiteExportTestSupport.assertSameAsGuest(
      build,
      'PortfolioStatsController.getStats',
      new Map<String, Object>()
    );
    SiteExportTestSupport.assertSameAsGuest(
      build,
      'DataSourceController.getSources',
      new Map<String, Object>{
        'names' => new List<Object>{ 'TestimonialController_Approved' }
      }
    );
    SiteExportTestSupport.assertSameAsGuest(
      build,
      'DataSourceController.getObjectSources',
      new Map<String, Object>{ 'objectNames' => new List<Object>{ 'Skill__c' } }
    );
    Test.stopTest();
  }
}
