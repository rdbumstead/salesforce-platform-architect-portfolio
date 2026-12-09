/**
 * @description       : Tests for the Portfolio_Preview_Read permission set, which a pull request
 *                      preview's read user holds beside Portfolio_Site_Build. Three things are
 *                      checked. Its shape: every grant is read only, it grants no class, page,
 *                      flow, custom permission, tab, app or user permission, and its object and
 *                      field reads equal Portfolio_Guest's, so the two stay in step when the guest
 *                      set gains a field. Parity: the preview reader gets what the real site guest
 *                      gets from every export call except the resume snapshot, which a preview
 *                      never reads. The calls that read testimonials and the marker counts need
 *                      the org's own rows and are checked in SiteExportTestimonialParityTest. And
 *                      that the preview reader cannot write, not even the testimonial the guest
 *                      may submit.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/08/2026
 * @Test Class        : [SiteExportPreviewReadTest]
 **/
@isTest
private class SiteExportPreviewReadTest {
  private static final String SNAPSHOT_CALL = 'ResumeSnapshotService.getSnapshot';

  @TestSetup
  static void setup() {
    SiteGuestTestSupport.createResumeGraph();
    TestFactory.createGithubCache(1);
    TestFactory.createJiraCache(1);
    insert SiteExportTestSupport.docsCacheRow();
    SiteExportTestSupport.createPreviewUser();
  }

  private static Id permissionSetId(String name) {
    return [SELECT Id FROM PermissionSet WHERE Name = :name LIMIT 1].Id;
  }

  private static Id previewSetId() {
    return permissionSetId(SiteExportTestSupport.PREVIEW_PERMISSION_SET);
  }

  private static Set<String> objectReads(Id permissionSetId) {
    Set<String> objects = new Set<String>();
    for (ObjectPermissions grant : [
      SELECT SobjectType
      FROM ObjectPermissions
      WHERE ParentId = :permissionSetId AND PermissionsRead = TRUE
    ]) {
      objects.add(grant.SobjectType);
    }
    return objects;
  }

  private static Set<String> fieldReads(Id permissionSetId) {
    Set<String> fields = new Set<String>();
    for (FieldPermissions grant : [
      SELECT Field
      FROM FieldPermissions
      WHERE ParentId = :permissionSetId AND PermissionsRead = TRUE
    ]) {
      fields.add(grant.Field);
    }
    return fields;
  }

  private static void assertSameAsGuest(
    String call,
    Map<String, Object> params
  ) {
    SiteExportTestSupport.assertSameAsGuest(
      SiteExportTestSupport.previewUser(),
      call,
      params
    );
  }

  private static Map<String, Object> none() {
    return new Map<String, Object>();
  }

  private static Map<String, Object> one(String name, Object value) {
    return new Map<String, Object>{ name => value };
  }

  @isTest
  static void shouldGrantOnlyReadOnEveryObject() {
    List<ObjectPermissions> grants = [
      SELECT
        SobjectType,
        PermissionsRead,
        PermissionsCreate,
        PermissionsEdit,
        PermissionsDelete,
        PermissionsViewAllRecords,
        PermissionsModifyAllRecords
      FROM ObjectPermissions
      WHERE ParentId = :previewSetId()
    ];
    Assert.isFalse(grants.isEmpty(), 'The preview set grants object reads');
    for (ObjectPermissions grant : grants) {
      String name = grant.SobjectType;
      Assert.isTrue(grant.PermissionsRead, name + ' is readable');
      Assert.isFalse(grant.PermissionsCreate, name + ' has no create');
      Assert.isFalse(grant.PermissionsEdit, name + ' has no edit');
      Assert.isFalse(grant.PermissionsDelete, name + ' has no delete');
      Assert.isFalse(
        grant.PermissionsViewAllRecords,
        name + ' has no view all'
      );
      Assert.isFalse(
        grant.PermissionsModifyAllRecords,
        name + ' has no modify all'
      );
    }
  }

  @isTest
  static void shouldGrantNoEditableField() {
    List<FieldPermissions> grants = [
      SELECT Field, PermissionsRead, PermissionsEdit
      FROM FieldPermissions
      WHERE ParentId = :previewSetId()
    ];
    Assert.isFalse(grants.isEmpty(), 'The preview set grants field reads');
    for (FieldPermissions grant : grants) {
      Assert.isTrue(grant.PermissionsRead, grant.Field + ' is readable');
      Assert.isFalse(grant.PermissionsEdit, grant.Field + ' is not editable');
    }
  }

  @isTest
  static void shouldGrantNoClassPageFlowOrCustomPermission() {
    List<String> granted = new List<String>();
    for (SetupEntityAccess access : [
      SELECT SetupEntityType, SetupEntityId
      FROM SetupEntityAccess
      WHERE ParentId = :previewSetId()
    ]) {
      granted.add(access.SetupEntityType + ' ' + access.SetupEntityId);
    }
    Assert.areEqual(
      new List<String>(),
      granted,
      'The preview set grants no class, page, flow, app or custom permission'
    );
  }

  @isTest
  static void shouldGrantNoTab() {
    Integer tabs = [
      SELECT COUNT()
      FROM PermissionSetTabSetting
      WHERE ParentId = :previewSetId()
    ];
    Assert.areEqual(0, tabs, 'The preview set shows no tab');
  }

  @isTest
  static void shouldGrantNoUserPermission() {
    // Every user permission is a Boolean field on PermissionSet whose name starts with
    // Permissions, so the check covers ones added in later releases too.
    List<String> names = new List<String>();
    for (
      Schema.SObjectField token : Schema.SObjectType.PermissionSet.fields.getMap()
        .values()
    ) {
      Schema.DescribeFieldResult describe = token.getDescribe();
      if (
        describe.getName().startsWith('Permissions') &&
        describe.getType() == Schema.DisplayType.BOOLEAN
      ) {
        names.add(describe.getName());
      }
    }
    Assert.isFalse(names.isEmpty(), 'PermissionSet describes its permissions');
    Id setId = previewSetId();
    SObject row = Database.query(
      'SELECT ' +
        String.join(names, ', ') +
        ' FROM PermissionSet WHERE Id = :setId'
    );
    List<String> enabled = new List<String>();
    for (String name : names) {
      if (row.get(name) == true) {
        enabled.add(name);
      }
    }
    Assert.areEqual(
      new List<String>(),
      enabled,
      'The preview set turns on no user permission'
    );
  }

  @isTest
  static void shouldReadTheSameObjectsAsTheGuest() {
    Set<String> guest = objectReads(
      permissionSetId(SiteGuestTestSupport.GUEST_PERMISSION_SET)
    );
    Assert.isFalse(guest.isEmpty(), 'The guest set grants object reads');
    // The guest set reads UserExternalCredential for its callouts. The preview set grants no
    // credential principal, so that read would do nothing, and it is left out on purpose.
    guest.remove('UserExternalCredential');
    Assert.areEqual(
      guest,
      objectReads(previewSetId()),
      'The preview set reads exactly the objects the guest set reads, apart from the credential object'
    );
  }

  @isTest
  static void shouldReadTheSameFieldsAsTheGuest() {
    Set<String> guest = fieldReads(
      permissionSetId(SiteGuestTestSupport.GUEST_PERMISSION_SET)
    );
    Assert.isFalse(guest.isEmpty(), 'The guest set grants field reads');
    Assert.areEqual(
      guest,
      fieldReads(previewSetId()),
      'The preview set reads exactly the fields the guest set reads'
    );
  }

  @isTest
  static void shouldNotLetThePreviewReaderCreateATestimonial() {
    String author = 'Preview write probe ' + Crypto.getRandomInteger();
    Boolean describedCreatable;
    Boolean refused = false;
    Test.startTest();
    System.runAs(SiteExportTestSupport.previewUser()) {
      describedCreatable = Schema.SObjectType.Testimonial__c.isCreateable();
      try {
        Database.insert(
          new Testimonial__c(Author_Name__c = author),
          AccessLevel.USER_MODE
        );
      } catch (DmlException e) {
        refused = true;
      } catch (SecurityException e) {
        refused = true;
      } catch (TypeException e) {
        // With no create on the object at all, the platform refuses the insert before it runs.
        refused = e.getMessage().contains('INSERT not allowed');
      }
    }
    Test.stopTest();
    Assert.isFalse(
      describedCreatable,
      'The preview reader has no testimonial create'
    );
    Assert.isTrue(refused, 'A user mode testimonial insert is refused');
    Assert.areEqual(
      0,
      [
        SELECT COUNT()
        FROM Testimonial__c
        WHERE Author_Name__c = :author
        WITH SYSTEM_MODE
      ],
      'No testimonial was saved'
    );
  }

  @isTest
  static void shouldNotLetThePreviewReaderChangeAnyObjectItReads() {
    Set<String> objects = objectReads(previewSetId());
    List<String> writable = new List<String>();
    Test.startTest();
    System.runAs(SiteExportTestSupport.previewUser()) {
      for (
        Schema.DescribeSObjectResult describe : Schema.describeSObjects(
          new List<String>(objects)
        )
      ) {
        if (
          describe.isCreateable() ||
          describe.isUpdateable() ||
          describe.isDeletable()
        ) {
          writable.add(describe.getName());
        }
      }
    }
    Test.stopTest();
    Assert.isFalse(objects.isEmpty(), 'The preview set grants object reads');
    Assert.areEqual(
      new List<String>(),
      writable,
      'The preview reader can create, edit or delete none of the objects it reads'
    );
  }

  @isTest
  static void shouldOpenTheExportForThePreviewReader() {
    RestResponse res;
    Test.startTest();
    System.runAs(SiteExportTestSupport.previewUser()) {
      res = SiteExportTestSupport.get(null, null);
    }
    Test.stopTest();
    Assert.areEqual(
      200,
      res.statusCode,
      'Portfolio_Site_Build opens the export for the preview reader'
    );
  }

  @isTest
  static void resumeReadsMatchTheGuest() {
    Test.startTest();
    assertSameAsGuest('ResumeController.getHeader', none());
    assertSameAsGuest('ResumeController.getTimeline', none());
    assertSameAsGuest(
      'ResumeController.getResume',
      one('persona', 'Architect')
    );
    assertSameAsGuest('ResumeController.getResume', one('persona', 'Engineer'));
    assertSameAsGuest(
      'ResumeController.getResume',
      one('persona', 'Consultant')
    );
    Test.stopTest();
  }

  @isTest
  static void projectReadsMatchTheGuest() {
    Test.startTest();
    assertSameAsGuest('ProjectCardController.getHomeCaseStudies', none());
    assertSameAsGuest('ProjectCardController.getBuildCounts', none());
    assertSameAsGuest('ProjectCardController.getPillarCards', none());
    assertSameAsGuest('TestimonialController.getFragments', none());
    Test.stopTest();
  }

  @isTest
  static void deliveryReadsMatchTheGuest() {
    Test.startTest();
    assertSameAsGuest(
      'DeliveryController.getRecentCommits',
      one('simulate', false)
    );
    assertSameAsGuest(
      'DeliveryController.getRecentCommits',
      one('simulate', true)
    );
    assertSameAsGuest('DeliveryController.getRoadmap', one('simulate', false));
    assertSameAsGuest('DeliveryController.getRoadmap', one('simulate', true));
    assertSameAsGuest('GovernanceController.getPipelineStatus', none());
    assertSameAsGuest('GovernanceController.getGovernanceEvidence', none());
    Test.stopTest();
  }

  @isTest
  static void coverLetterSampleReadMatchesTheGuest() {
    Test.startTest();
    assertSameAsGuest('CoverLetterSampleController.getSamples', none());
    Test.stopTest();
  }

  @isTest
  static void sourceReadsMatchTheGuest() {
    List<String> keys = new List<String>(SiteExportCalls.docKeys());
    Assert.areEqual(
      1,
      keys.size(),
      'The docs list names the one fetched document'
    );
    Test.startTest();
    assertSameAsGuest('SourceController.getDocs', none());
    assertSameAsGuest('SourceController.getDoc', one('docKey', keys[0]));
    assertSameAsGuest(
      'SourceController.getSourceFiles',
      one('sourceKey', 'apiTester')
    );
    Test.stopTest();
  }

  @isTest
  static void schemaGraphsMatchTheGuest() {
    Test.startTest();
    assertPortfolioGraphMatchesApartFromTheAuthorFlag();
    assertSameAsGuest(
      'SchemaService.getSchemaGraph',
      one('scope', 'employerHub')
    );
    Test.stopTest();
  }

  /**
   * The data model marks a field required only when the reader can create the record. The guest
   * can create a testimonial and the preview reader can create nothing, so the testimonial's
   * author name is required for the guest alone. That one flag may differ and nothing else may.
   */
  private static void assertPortfolioGraphMatchesApartFromTheAuthorFlag() {
    String call = 'SchemaService.getSchemaGraph';
    Map<String, Object> params = one('scope', 'portfolio');
    String guestJson;
    System.runAs(SiteGuestTestSupport.preparedGuest()) {
      guestJson = SiteExportResource.serialize(
        SiteExportCalls.run(call, params)
      );
    }
    String exported;
    System.runAs(SiteExportTestSupport.previewUser()) {
      exported = SiteExportTestSupport.resultText(
        call,
        SiteExportTestSupport.get(call, JSON.serialize(params))
      );
    }
    String requiredForGuest = '"label":"Author Name","isRequired":true,"apiName":"Author_Name__c"';
    String notRequired = '"label":"Author Name","isRequired":false,"apiName":"Author_Name__c"';
    String guestMasked = SiteExportTestSupport.masked(guestJson);
    Assert.areEqual(
      1,
      guestMasked.countMatches(requiredForGuest),
      'The guest reads the testimonial author name as required, once'
    );
    String expected = guestMasked.replace(requiredForGuest, notRequired);
    String actual = SiteExportTestSupport.masked(exported);
    Assert.isTrue(
      expected == actual,
      'The portfolio data model differs from what the guest reads in more than the author name flag. ' +
      SiteExportTestSupport.firstDifference(expected, actual)
    );
    Assert.isFalse(
      exported.contains(SiteGuestTestSupport.OWNER_EMAIL),
      call + ' must not carry my email'
    );
    Assert.isFalse(
      exported.contains(SiteGuestTestSupport.OWNER_PHONE),
      call + ' must not carry my phone'
    );
  }

  @isTest
  static void sourceMarkersMatchTheGuest() {
    Test.startTest();
    assertSameAsGuest(
      'DataSourceController.getSources',
      one(
        'names',
        new List<Object>{ 'ResumeController_Roles', 'ResumeController_Skills' }
      )
    );
    Test.stopTest();
  }

  @isTest
  static void siteSettingsReadsMatchTheGuest() {
    Test.startTest();
    assertSameAsGuest('DecisionMatrixController.getMatrix', none());
    assertSameAsGuest('SkillGraphController.getCertificationLinks', none());
    assertSameAsGuest('FooterController.getLinks', none());
    assertSameAsGuest('ApiLabController.getCatalog', none());
    assertSameAsGuest('ApiLabController.getPostmanRunUrl', none());
    assertSameAsGuest('ApiLabController.getVersionlessUrls', none());
    assertSameAsGuest('ApiLabOptionsController.getOptions', none());
    Test.stopTest();
  }

  @isTest
  static void previewParityCoversEveryCallButTheSnapshot() {
    // The parity methods here and the preview methods in SiteExportTestimonialParityTest name
    // these calls. The list must equal the allowlist without the resume snapshot, so a call
    // added to the export without a preview parity check fails here.
    Set<String> tested = new Set<String>{
      'ResumeController.getHeader',
      'ResumeController.getTimeline',
      'ResumeController.getResume',
      'ProjectCardController.getHomeCaseStudies',
      'ProjectCardController.getBuildCounts',
      'ProjectCardController.getPillarCards',
      'TestimonialController.getHomeTestimonials',
      'TestimonialController.getApprovedTestimonials',
      'TestimonialController.getFragments',
      'DeliveryController.getRecentCommits',
      'DeliveryController.getRoadmap',
      'GovernanceController.getPipelineStatus',
      'GovernanceController.getGovernanceEvidence',
      'CoverLetterSampleController.getSamples',
      'PortfolioStatsController.getStats',
      'SourceController.getDocs',
      'SourceController.getDoc',
      'SourceController.getSourceFiles',
      'SchemaService.getSchemaGraph',
      'DataSourceController.getSources',
      'DataSourceController.getObjectSources',
      'DecisionMatrixController.getMatrix',
      'SkillGraphController.getCertificationLinks',
      'FooterController.getLinks',
      'ApiLabController.getCatalog',
      'ApiLabController.getPostmanRunUrl',
      'ApiLabController.getVersionlessUrls',
      'ApiLabOptionsController.getOptions'
    };
    Set<String> served = new Set<String>(SiteExportCalls.describe().keySet());
    Assert.isTrue(
      served.remove(SNAPSHOT_CALL),
      'The export serves the snapshot'
    );
    Assert.areEqual(
      served,
      tested,
      'Every export call a preview reads has a preview parity check'
    );
  }
}
