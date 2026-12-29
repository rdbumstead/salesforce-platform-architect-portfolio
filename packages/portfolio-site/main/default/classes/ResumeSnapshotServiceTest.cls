/**
 * @description       : Tests for ResumeSnapshotService. Builds its own small resume graph with
 *                      invented names, reads the snapshot as a build user set up the way
 *                      production's is, and checks the contract, each failure path, the primary
 *                      role rules, a bulk read over 200 records, that the read only user the main
 *                      site build reads as gets the same snapshot, and that the site guest can read
 *                      neither the snapshot nor the new fields, except the skill priority the
 *                      Skills page tiers need.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 11/14/2026
 * @Test Class        : [ResumeSnapshotServiceTest]
 **/
@isTest
private class ResumeSnapshotServiceTest {
  private static final Integer BULK_SKILLS = 205;
  private static final String CALL = 'ResumeSnapshotService.getSnapshot';
  private static final List<String> NEW_FIELDS = new List<String>{
    'Requirement_Tags__c',
    'Selection_Priority__c',
    'Is_Verified__c',
    'Visibility__c'
  };

  @TestSetup
  static void setup() {
    new Graph().create();
    SiteExportTestSupport.createBuildUser();
  }

  /** Builds the test graph: two current roles at two employers, one of them primary. */
  private class Graph {
    private void create() {
      Account primaryEmployer = new Account(Name = 'Sample Employer Alpha');
      Account sideEmployer = new Account(Name = 'Sample Employer Beta');
      insert new List<Account>{ primaryEmployer, sideEmployer };
      Contact owner = new Contact(
        FirstName = 'Snapshot',
        LastName = 'Owner',
        Is_Portfolio_Owner__c = true,
        AccountId = primaryEmployer.Id
      );
      insert owner;

      Experience__c primary = role('Lead Engineer', primaryEmployer, owner, 1);
      primary.Is_Current_Role__c = true;
      primary.Is_Primary_Role__c = true;
      primary.Start_Date__c = Date.newInstance(2025, 4, 1);
      Experience__c sideRole = role(
        'Part Time Advisor',
        sideEmployer,
        owner,
        2
      );
      sideRole.Is_Current_Role__c = true;
      sideRole.Start_Date__c = Date.newInstance(2023, 1, 1);
      Experience__c older = role('Analyst', sideEmployer, owner, 3);
      older.Start_Date__c = Date.newInstance(2018, 1, 1);
      older.End_Date__c = Date.newInstance(2022, 12, 31);
      insert new List<Experience__c>{ primary, sideRole, older };

      Experience_Highlight__c tagged = bullet(
        primary,
        'Led a release train',
        1
      );
      tagged.Requirement_Tags__c = 'ci-cd;leadership';
      tagged.Is_Verified__c = true;
      tagged.Selection_Priority__c = '1';
      insert new List<Experience_Highlight__c>{
        tagged,
        bullet(primary, 'Built an integration layer', 2),
        bullet(older, 'Wrote reports', 1)
      };

      List<Skill__c> skills = new List<Skill__c>();
      for (Integer i = 0; i < BULK_SKILLS; i++) {
        skills.add(
          new Skill__c(
            Name = 'Skill ' + String.valueOf(i).leftPad(3, '0'),
            Category_Order__c = 1
          )
        );
      }
      insert skills;
      insert new List<Project__c>{
        new Project__c(
          Name = 'Invented Project',
          Sort_Order__c = 1,
          Status__c = 'Active Development',
          Business_Value__c = 'Cut the  wait for an invented' +
            String.fromCharArray(new List<Integer>{ 10 }) +
            'team.',
          Solution__c = 'An invented   solution.',
          Context_Line__c = 'An invented   problem.',
          My_Part__c = 'I built  the invented part.',
          Decision_Line__c = 'One invented   decision.'
        ),
        new Project__c(
          Name = 'Invented Bare Project',
          Sort_Order__c = 4,
          Status__c = 'Active Development',
          Business_Value__c = '   ',
          Decision_Line__c = '   '
        ),
        new Project__c(Name = 'Unlisted Blank Project', Sort_Order__c = 2),
        new Project__c(
          Name = 'Unlisted Archived Project',
          Sort_Order__c = 3,
          Status__c = 'Archived'
        )
      };
      Contact other = new Contact(LastName = 'Other Person');
      insert other;
      insert new List<Certification__c>{
        new Certification__c(
          Name = 'Invented Credential',
          Contact__c = owner.Id
        ),
        new Certification__c(
          Name = 'Retired Invented Credential',
          Contact__c = owner.Id,
          Is_Retired__c = true
        ),
        new Certification__c(
          Name = 'Someone Else Credential',
          Contact__c = other.Id
        )
      };
      insert new List<Resume_Variant__c>{
        variant('engineer-headline', 'Headline', 'An invented headline'),
        variant('engineer-summary', 'Summary', 'An invented summary.')
      };
    }

    private Experience__c role(
      String name,
      Account employer,
      Contact owner,
      Integer sortOrder
    ) {
      return new Experience__c(
        Name = name,
        Employer__c = employer.Id,
        Contact__c = owner.Id,
        Sort_Order__c = sortOrder
      );
    }

    private Experience_Highlight__c bullet(
      Experience__c role,
      String text,
      Integer sortOrder
    ) {
      return new Experience_Highlight__c(
        Name = text,
        Experience__c = role.Id,
        Description__c = text,
        Persona_Tag__c = 'Engineer',
        Sort_Order__c = sortOrder
      );
    }
  }

  private static Resume_Variant__c variant(
    String key,
    String variantType,
    String text
  ) {
    return new Resume_Variant__c(
      Name = key,
      Public_Key__c = key,
      Variant_Type__c = variantType,
      Title_Family__c = 'engineer',
      Text__c = text
    );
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

  private static ResumeSnapshotService.Snapshot buildAsBuildUser() {
    ResumeSnapshotService.Snapshot snapshot;
    System.runAs(buildUser()) {
      snapshot = ResumeSnapshotService.build();
    }
    return snapshot;
  }

  private static String failureAsBuildUser() {
    try {
      buildAsBuildUser();
    } catch (ResumeSnapshotService.SnapshotException e) {
      return e.getMessage();
    }
    Assert.fail('The snapshot should have refused the data');
    return null;
  }

  private static ResumeSnapshotService.Item itemById(
    ResumeSnapshotService.Snapshot snapshot,
    String id
  ) {
    for (ResumeSnapshotService.Item item : snapshot.items) {
      if (item.id == id) {
        return item;
      }
    }
    return null;
  }

  private static String keyOf(String description) {
    return [
      SELECT Public_Key__c
      FROM Experience_Highlight__c
      WHERE Name = :description
      LIMIT 1
    ]
    .Public_Key__c;
  }

  @isTest
  static void shouldReadEveryItemInBulkWhenOverTwoHundredRecords() {
    Test.startTest();
    ResumeSnapshotService.Snapshot snapshot = buildAsBuildUser();
    Test.stopTest();
    Map<String, Integer> counts = new Map<String, Integer>();
    for (ResumeSnapshotService.Item item : snapshot.items) {
      counts.put(item.itemType, (counts.get(item.itemType) ?? 0) + 1);
    }
    Assert.areEqual(BULK_SKILLS, counts.get('skill'), 'Every skill is read');
    Assert.areEqual(3, counts.get('bullet'), 'Every bullet is read');
    Assert.areEqual(2, counts.get('project'), 'Both listed projects are read');
    Assert.areEqual(1, counts.get('certification'), 'The credential is read');
    Assert.areEqual(1, counts.get('headline'), 'The headline is read');
    Assert.areEqual(1, counts.get('summary'), 'The summary is read');
    Assert.areEqual(3, snapshot.roles.size(), 'Every role is read');
    Assert.areEqual(1, snapshot.version, 'The contract version');
  }

  @isTest
  static void shouldNameThePrimaryEmployerWhenTwoRolesAreCurrent() {
    Test.startTest();
    ResumeSnapshotService.Snapshot snapshot = buildAsBuildUser();
    Test.stopTest();
    Assert.areEqual('Snapshot Owner', snapshot.owner.name, 'My Contact');
    Assert.areEqual(
      'Sample Employer Alpha',
      snapshot.owner.currentEmployer,
      'The primary role decides the current employer'
    );
    Integer current = 0;
    for (ResumeSnapshotService.Role role : snapshot.roles) {
      current += role.current ? 1 : 0;
    }
    Assert.areEqual(2, current, 'Both current roles keep their current flag');
  }

  @isTest
  static void shouldCarryTagsPriorityAndVerifiedWhenSet() {
    Test.startTest();
    ResumeSnapshotService.Snapshot snapshot = buildAsBuildUser();
    Test.stopTest();
    ResumeSnapshotService.Item tagged = itemById(
      snapshot,
      keyOf('Led a release train')
    );
    Assert.areEqual(
      new List<String>{ 'ci-cd', 'leadership' },
      tagged.tags,
      'Tags come out as a list'
    );
    Assert.areEqual(1, tagged.priority, 'Priority comes out as a number');
    Assert.isTrue(tagged.verified, 'A verified item says so');
    Assert.areEqual('public', tagged.visibility, 'Visibility in lower case');
    Assert.isNotNull(tagged.roleId, 'A bullet names its role');
  }

  @isTest
  static void shouldMarkANewItemUnverifiedWhenNotTicked() {
    Test.startTest();
    ResumeSnapshotService.Snapshot snapshot = buildAsBuildUser();
    Test.stopTest();
    ResumeSnapshotService.Item fresh = itemById(snapshot, 'engineer-summary');
    Assert.isFalse(fresh.verified, 'A new item starts unverified');
    Assert.areEqual(2, fresh.priority, 'A new item starts at priority 2');
    Assert.areEqual(0, fresh.tags.size(), 'No tags is an empty list');
    Assert.isNull(fresh.roleId, 'Only bullets carry a role');
  }

  @isTest
  static void shouldWriteTheContractKeysWhenReadThroughTheExport() {
    RestResponse res;
    Test.startTest();
    System.runAs(buildUser()) {
      res = SiteExportTestSupport.get(CALL, null);
    }
    Test.stopTest();
    Map<String, Object> body = (Map<String, Object>) JSON.deserializeUntyped(
      res.responseBody.toString()
    );
    Assert.areEqual(200, res.statusCode, 'The build user reads the snapshot');
    Map<String, Object> result = (Map<String, Object>) body.get('result');
    Assert.areEqual(
      new Set<String>{ 'version', 'generatedAt', 'owner', 'roles', 'items' },
      result.keySet(),
      'The top level keys of the contract'
    );
    Map<String, Object> firstRole = (Map<String, Object>) ((List<Object>) result.get(
      'roles'
    ))[0];
    Assert.isTrue(
      firstRole.keySet()
        .containsAll(
          new Set<String>{ 'id', 'employer', 'title', 'start', 'current' }
        ),
      'Role keys of the contract'
    );
    Map<String, Object> firstItem = (Map<String, Object>) ((List<Object>) result.get(
      'items'
    ))[0];
    Assert.isTrue(
      firstItem.keySet()
        .containsAll(
          new Set<String>{
            'id',
            'type',
            'text',
            'tags',
            'priority',
            'verified',
            'visibility'
          }
        ),
      'Item keys of the contract'
    );
  }

  @isTest
  static void shouldReadTheSameSnapshotWhenReadByTheReadOnlyUser() {
    // The main site build reads the snapshot as this user, under a read PERMIT.
    User reader = SiteExportTestSupport.createPreviewUser();
    String expected;
    System.runAs(buildUser()) {
      expected = SiteExportTestSupport.resultText(
        CALL,
        SiteExportTestSupport.get(CALL, null)
      );
    }
    String actual;
    Test.startTest();
    System.runAs(reader) {
      actual = SiteExportTestSupport.resultText(
        CALL,
        SiteExportTestSupport.get(CALL, null)
      );
    }
    Test.stopTest();
    String expectedMasked = SiteExportTestSupport.masked(expected);
    String actualMasked = SiteExportTestSupport.masked(actual);
    Assert.isTrue(
      expectedMasked == actualMasked,
      'The read only user reads what the build user reads. ' +
      SiteExportTestSupport.firstDifference(expectedMasked, actualMasked)
    );
  }

  private static ResumeSnapshotService.Item itemWithText(
    ResumeSnapshotService.Snapshot snapshot,
    String text
  ) {
    for (ResumeSnapshotService.Item item : snapshot.items) {
      if (item.text == text) {
        return item;
      }
    }
    return null;
  }

  @isTest
  static void shouldCarryProjectValueAndSolutionOnOneLine() {
    Test.startTest();
    ResumeSnapshotService.Snapshot snapshot = buildAsBuildUser();
    Test.stopTest();
    ResumeSnapshotService.Item project = itemWithText(
      snapshot,
      'Invented Project'
    );
    Assert.areEqual(
      'Cut the wait for an invented team.',
      project.value,
      'The business value, spacing collapsed'
    );
    Assert.areEqual(
      'An invented solution.',
      project.solution,
      'The solution, spacing collapsed'
    );
  }

  @isTest
  static void shouldCarryTheProjectStoryLinesOnOneLine() {
    Test.startTest();
    ResumeSnapshotService.Snapshot snapshot = buildAsBuildUser();
    Test.stopTest();
    ResumeSnapshotService.Item project = itemWithText(
      snapshot,
      'Invented Project'
    );
    Assert.areEqual(
      'An invented problem.',
      project.problem,
      'The problem comes from the context line, spacing collapsed'
    );
    Assert.areEqual(
      'I built the invented part.',
      project.part,
      'My part, spacing collapsed'
    );
    Assert.areEqual(
      'One invented decision.',
      project.decision,
      'The decision, spacing collapsed'
    );
  }

  @isTest
  static void shouldLeaveTheProjectStoryLinesNullWhenBlank() {
    Test.startTest();
    ResumeSnapshotService.Snapshot snapshot = buildAsBuildUser();
    Test.stopTest();
    ResumeSnapshotService.Item bare = itemWithText(
      snapshot,
      'Invented Bare Project'
    );
    Assert.isNull(bare.problem, 'A missing context line is null');
    Assert.isNull(bare.part, 'A missing part is null');
    Assert.isNull(bare.decision, 'A blank decision is null');
  }

  @isTest
  static void shouldLeaveProjectValueNullWhenBlank() {
    Test.startTest();
    ResumeSnapshotService.Snapshot snapshot = buildAsBuildUser();
    Test.stopTest();
    ResumeSnapshotService.Item bare = itemWithText(
      snapshot,
      'Invented Bare Project'
    );
    Assert.isNull(bare.value, 'A blank value is null');
    Assert.isNull(bare.solution, 'A missing solution is null');
  }

  @isTest
  static void shouldCarryTheTitleFamilyOnVariants() {
    Test.startTest();
    ResumeSnapshotService.Snapshot snapshot = buildAsBuildUser();
    Test.stopTest();
    Assert.areEqual(
      'engineer',
      itemWithText(snapshot, 'An invented headline').titleFamily,
      'The headline family'
    );
    Assert.areEqual(
      'engineer',
      itemWithText(snapshot, 'An invented summary.').titleFamily,
      'The summary family'
    );
  }

  @isTest
  static void shouldWriteTheNewKeysOnlyOnTheirTypes() {
    Map<String, Object> contract;
    Test.startTest();
    System.runAs(buildUser()) {
      contract = ResumeSnapshotService.getSnapshot();
    }
    Test.stopTest();
    Integer checked = 0;
    for (Object raw : (List<Object>) contract.get('items')) {
      Map<String, Object> item = (Map<String, Object>) raw;
      String itemType = (String) item.get('type');
      Boolean variant = itemType == 'headline' || itemType == 'summary';
      Assert.areEqual(
        variant,
        item.containsKey('titleFamily'),
        'titleFamily on variants only: ' + item.get('id')
      );
      Assert.areEqual(
        itemType == 'project',
        item.containsKey('value') && item.containsKey('solution'),
        'value and solution on projects only: ' + item.get('id')
      );
      for (String key : new List<String>{ 'problem', 'part', 'decision' }) {
        Assert.areEqual(
          itemType == 'project',
          item.containsKey(key),
          key + ' on projects only: ' + item.get('id')
        );
      }
      checked++;
    }
    Assert.isTrue(checked > 0, 'Items were checked');
  }

  private static Set<String> projectTexts(
    ResumeSnapshotService.Snapshot snapshot
  ) {
    Set<String> texts = new Set<String>();
    for (ResumeSnapshotService.Item item : snapshot.items) {
      if (item.itemType == 'project') {
        texts.add(item.text);
      }
    }
    return texts;
  }

  @isTest
  static void shouldKeepAListedProjectWhenItsStatusIsShownOnTheSite() {
    Test.startTest();
    Set<String> texts = projectTexts(buildAsBuildUser());
    Test.stopTest();
    Assert.isTrue(texts.contains('Invented Project'), 'A listed project stays');
  }

  @isTest
  static void shouldLeaveOutAProjectWhenItHasNoStatus() {
    Test.startTest();
    Set<String> texts = projectTexts(buildAsBuildUser());
    Test.stopTest();
    Assert.isFalse(
      texts.contains('Unlisted Blank Project'),
      'A project with no status is not on the site, so not in the snapshot'
    );
  }

  @isTest
  static void shouldLeaveOutAProjectWhenItsStatusIsNotListed() {
    Test.startTest();
    Set<String> texts = projectTexts(buildAsBuildUser());
    Test.stopTest();
    Assert.isFalse(
      texts.contains('Unlisted Archived Project'),
      'An archived project is not on the site, so not in the snapshot'
    );
  }

  @isTest
  static void shouldListTheSameStatusesAsTheSite() {
    Assert.areEqual(
      new Set<String>{
        'Live – In Production',
        'Live – Demo / Reference',
        'Active Development'
      },
      ResumeSnapshotService.LISTED_PROJECT_STATUSES,
      'The three statuses the public pages list'
    );
  }

  private static Set<String> certificationTexts(
    ResumeSnapshotService.Snapshot snapshot
  ) {
    Set<String> texts = new Set<String>();
    for (ResumeSnapshotService.Item item : snapshot.items) {
      if (item.itemType == 'certification') {
        texts.add(item.text);
      }
    }
    return texts;
  }

  @isTest
  static void shouldKeepACurrentCertificationOfTheOwner() {
    Test.startTest();
    Set<String> texts = certificationTexts(buildAsBuildUser());
    Test.stopTest();
    Assert.isTrue(
      texts.contains('Invented Credential'),
      'A current credential of mine stays'
    );
  }

  @isTest
  static void shouldLeaveOutARetiredCertification() {
    Test.startTest();
    Set<String> texts = certificationTexts(buildAsBuildUser());
    Test.stopTest();
    Assert.isFalse(
      texts.contains('Retired Invented Credential'),
      'A retired credential is never offered as evidence'
    );
  }

  @isTest
  static void shouldLeaveOutACertificationOfAnotherContact() {
    Test.startTest();
    Set<String> texts = certificationTexts(buildAsBuildUser());
    Test.stopTest();
    Assert.isFalse(
      texts.contains('Someone Else Credential'),
      'Only my credentials are in the snapshot'
    );
  }

  @isTest
  static void shouldFailWhenARecordIsNotPublic() {
    Skill__c skill = [SELECT Id, Public_Key__c FROM Skill__c LIMIT 1];
    skill.Visibility__c = null;
    update skill;
    Test.startTest();
    String message = failureAsBuildUser();
    Test.stopTest();
    Assert.isTrue(message.contains(skill.Public_Key__c), 'Names the record');
    Assert.isTrue(message.contains('Only Public'), 'Says why');
  }

  @isTest
  static void shouldFailWhenTwoItemsShareAnId() {
    Skill__c skill = [SELECT Public_Key__c FROM Skill__c LIMIT 1];
    insert variant(skill.Public_Key__c, 'Headline', 'A clashing headline');
    Test.startTest();
    String message = failureAsBuildUser();
    Test.stopTest();
    Assert.isTrue(message.contains('share the id'), 'Says two items clash');
  }

  @isTest
  static void shouldFailWhenAnItemHasNoId() {
    insert variant(null, 'Summary', 'A summary with no key');
    Test.startTest();
    String message = failureAsBuildUser();
    Test.stopTest();
    Assert.isTrue(
      message.contains('has no Public_Key__c'),
      'Says the id is missing'
    );
  }

  @isTest
  static void shouldFailWhenAnItemHasNoPriority() {
    Project__c project = [SELECT Id FROM Project__c LIMIT 1];
    project.Selection_Priority__c = null;
    update project;
    Test.startTest();
    String message = failureAsBuildUser();
    Test.stopTest();
    Assert.isTrue(
      message.contains('no Selection_Priority__c'),
      'Says the priority is missing'
    );
  }

  @isTest
  static void shouldFailWhenAVariantHasNoType() {
    Resume_Variant__c headline = variant('no-type', null, 'Text with no type');
    insert headline;
    Test.startTest();
    String message = failureAsBuildUser();
    Test.stopTest();
    Assert.isTrue(
      message.contains('no Variant_Type__c'),
      'Says the type is missing'
    );
  }

  @isTest
  static void shouldFailWhenNoRoleIsPrimary() {
    Experience__c primary = [
      SELECT Id
      FROM Experience__c
      WHERE Is_Primary_Role__c = TRUE
    ];
    primary.Is_Primary_Role__c = false;
    update primary;
    Test.startTest();
    String message = failureAsBuildUser();
    Test.stopTest();
    Assert.isTrue(
      message.startsWith('No role is ticked'),
      'Says no role is primary'
    );
  }

  @isTest
  static void shouldFailWhenTwoRolesArePrimary() {
    Experience__c side = [
      SELECT Id
      FROM Experience__c
      WHERE Name = 'Part Time Advisor'
    ];
    side.Is_Primary_Role__c = true;
    update side;
    Test.startTest();
    String message = failureAsBuildUser();
    Test.stopTest();
    Assert.isTrue(
      message.startsWith('2 roles are ticked'),
      'Says two roles are primary'
    );
  }

  @isTest
  static void shouldFailWhenThePrimaryRoleIsNotCurrent() {
    Experience__c primary = [
      SELECT Id
      FROM Experience__c
      WHERE Is_Primary_Role__c = TRUE
    ];
    Experience__c older = [SELECT Id FROM Experience__c WHERE Name = 'Analyst'];
    primary.Is_Primary_Role__c = false;
    older.Is_Primary_Role__c = true;
    update new List<Experience__c>{ primary, older };
    Test.startTest();
    String message = failureAsBuildUser();
    Test.stopTest();
    Assert.isTrue(
      message.contains('is not marked Is_Current_Role__c'),
      'Says the primary role must be current'
    );
  }

  @isTest
  static void shouldFailWhenNoContactIsTheOwner() {
    Contact owner = [SELECT Id FROM Contact WHERE Is_Portfolio_Owner__c = TRUE];
    owner.Is_Portfolio_Owner__c = false;
    update owner;
    Test.startTest();
    String message = failureAsBuildUser();
    Test.stopTest();
    Assert.isTrue(
      message.contains('portfolio owner'),
      'Says my Contact is missing'
    );
  }

  @isTest
  static void shouldHideTheNewFieldsFromTheGuest() {
    User guest = SiteGuestTestSupport.preparedGuest();
    Map<String, Schema.SObjectType> types = Schema.getGlobalDescribe();
    List<String> readable = new List<String>();
    Boolean variantReadable;
    Test.startTest();
    System.runAs(guest) {
      for (
        String objectName : new List<String>{
          'Experience_Highlight__c',
          'Skill__c',
          'Project__c',
          'Certification__c',
          'Resume_Variant__c'
        }
      ) {
        Map<String, Schema.SObjectField> fields = types.get(objectName)
          .getDescribe()
          .fields.getMap();
        for (String fieldName : NEW_FIELDS) {
          if (fields.get(fieldName).getDescribe().isAccessible()) {
            readable.add(objectName + '.' + fieldName);
          }
        }
      }
      if (
        Schema.sObjectType.Experience__c.fields.Is_Primary_Role__c.isAccessible()
      ) {
        readable.add('Experience__c.Is_Primary_Role__c');
      }
      variantReadable = Schema.sObjectType.Resume_Variant__c.isAccessible();
    }
    Test.stopTest();
    // The skill tiers on the Skills page read the skill priority as the guest (ADR-009,
    // amendment of 2026-11-14 on tiers). Every other new field stays hidden.
    Assert.areEqual(
      new List<String>{ 'Skill__c.Selection_Priority__c' },
      readable,
      'The guest reads only the skill priority among the new fields'
    );
    Assert.isFalse(variantReadable, 'The guest cannot read the variant object');
  }

  @isTest
  static void shouldRefuseTheGuestWhenItBuildsTheSnapshot() {
    User guest = SiteGuestTestSupport.preparedGuest();
    String message;
    Test.startTest();
    System.runAs(guest) {
      try {
        ResumeSnapshotService.build();
      } catch (ResumeSnapshotService.SnapshotException e) {
        message = e.getMessage();
      }
    }
    Test.stopTest();
    Assert.isTrue(
      message != null && message.contains('Site_Build_Export'),
      'The guest never builds the snapshot'
    );
  }

  @isTest
  static void shouldRefuseTheGuestWhenItReadsTheExport() {
    User guest = SiteGuestTestSupport.preparedGuest();
    RestResponse res;
    Test.startTest();
    System.runAs(guest) {
      res = SiteExportTestSupport.get(CALL, null);
    }
    Test.stopTest();
    Assert.areEqual(403, res.statusCode, 'The export refuses the guest');
  }

  @isTest
  static void shouldRefuseAUserWithoutTheBuildPermission() {
    User withoutPermission = SiteExportTestSupport.createUserWithoutBuildPermission();
    Boolean refused = false;
    Test.startTest();
    System.runAs(withoutPermission) {
      try {
        ResumeSnapshotService.build();
      } catch (ResumeSnapshotService.SnapshotException e) {
        refused = true;
      }
    }
    Test.stopTest();
    Assert.isTrue(refused, 'Without the build permission set nothing is read');
  }

  @isTest
  static void shouldNameAVariantByIdWhenItHasNoKeyAndNoType() {
    Resume_Variant__c orphan = variant(null, null, 'Orphan text');
    insert orphan;
    Test.startTest();
    String message = failureAsBuildUser();
    Test.stopTest();
    Assert.isTrue(
      message.contains(String.valueOf(orphan.Id)),
      'With no key the record Id names it: ' + message
    );
    Assert.isTrue(
      message.contains('has no Variant_Type__c'),
      'Says the type is missing'
    );
  }

  @isTest
  static void shouldFailWhenAnItemHasNoText() {
    insert variant('no-text-variant', 'Summary', null);
    Test.startTest();
    String message = failureAsBuildUser();
    Test.stopTest();
    Assert.isTrue(
      message.contains('no-text-variant has no text'),
      'Names the item with no text: ' + message
    );
  }

  @isTest
  static void shouldFailWhenARoleHasNoKey() {
    Contact owner = [SELECT Id FROM Contact WHERE Is_Portfolio_Owner__c = TRUE];
    PublicKeyService.suspended = true;
    insert new Experience__c(
      Name = 'Keyless Role',
      Contact__c = owner.Id,
      Sort_Order__c = 9
    );
    PublicKeyService.suspended = false;
    Test.startTest();
    String message = failureAsBuildUser();
    Test.stopTest();
    Assert.isTrue(
      message.contains('The role Keyless Role has no Public_Key__c'),
      'Names the role: ' + message
    );
  }
}
