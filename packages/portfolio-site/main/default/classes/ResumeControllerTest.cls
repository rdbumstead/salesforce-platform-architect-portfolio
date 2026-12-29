/**
 * @description       : Tests for ResumeController.
 *                      Guest tests run as the real Portfolio1 site guest user.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/21/2026
 **/
@isTest
private class ResumeControllerTest {
  @TestSetup
  static void setup() {
    SiteGuestTestSupport.createResumeGraph();
  }

  @isTest
  static void getResumeAsGuestReturnsEverySection() {
    User guest = SiteGuestTestSupport.preparedGuest();
    ResumeController.ResumeData resume;

    Test.startTest();
    System.runAs(guest) {
      resume = ResumeController.getResume(null);
    }
    Test.stopTest();

    Assert.isNull(resume.persona, 'Blank persona should come back null');
    Assert.areEqual('Test Owner', resume.header.name, 'Header name');
    Assert.areEqual('Solution Architect', resume.header.title, 'Header title');
    Assert.areEqual(
      'https://github.com/test-owner',
      resume.header.gitHubUrl,
      'Header GitHub link'
    );
    Assert.areEqual(3, resume.roles.size(), 'Every role is returned');
    Assert.areEqual('Test Employer', resume.roles[0].employer, 'Employer name');
    Assert.areEqual(2, resume.skillGroups.size(), 'Two skill categories');
    Assert.areEqual(2, resume.certifications.size(), 'Two certifications');
    Assert.areEqual(1, resume.education.size(), 'One education entry');
    Assert.areEqual('Test Issuer', resume.certifications[0].issuer, 'Issuer');
  }

  @isTest
  static void getResumeAsGuestSerializedResultHasNoContactDetails() {
    User guest = SiteGuestTestSupport.preparedGuest();
    String serialized;

    Test.startTest();
    System.runAs(guest) {
      serialized = JSON.serialize(ResumeController.getResume('Architect'));
    }
    Test.stopTest();

    Assert.isTrue(serialized.contains('Test Owner'), 'Owner header is present');
    Assert.isFalse(
      serialized.contains(SiteGuestTestSupport.OWNER_EMAIL),
      'No email address may reach a guest'
    );
    Assert.isFalse(
      serialized.contains(SiteGuestTestSupport.OWNER_PHONE),
      'No phone number may reach a guest'
    );
    Assert.isFalse(
      serialized.contains(SiteGuestTestSupport.OWNER_STREET),
      'No address may reach a guest'
    );
    Assert.isFalse(serialized.contains('@'), 'No email-like value at all');
  }

  /**
   * Gives the two past roles start dates whose order is the reverse of their end dates, so
   * the tests prove the roles sort by start date: Past Role ended later but
   * started earlier than Older Role.
   */
  private static void setStartDatesAgainstEndDates() {
    List<Experience__c> roles = [
      SELECT Id, Name
      FROM Experience__c
      WHERE Name IN ('Past Role', 'Older Role')
    ];
    for (Experience__c role : roles) {
      role.Start_Date__c = role.Name == 'Past Role'
        ? Date.newInstance(2015, 1, 1)
        : Date.newInstance(2018, 1, 1);
    }
    update roles;
  }

  @isTest
  static void getResumeRolesOrderCurrentThenNewestStart() {
    setStartDatesAgainstEndDates();

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume('');
    Test.stopTest();

    Assert.areEqual(
      'Current Role',
      resume.roles[0].title,
      'Current role first'
    );
    Assert.isTrue(resume.roles[0].isCurrent, 'Current flag');
    Assert.areEqual(
      'Older Role',
      resume.roles[1].title,
      'Newest start date next, though it ended earlier'
    );
    Assert.areEqual('Past Role', resume.roles[2].title, 'Oldest start last');
  }

  @isTest
  static void getResumeBlankPersonaReturnsAllHighlightsBySortOrder() {
    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(null);
    Test.stopTest();

    Assert.areEqual(
      new List<String>{
        'Locked',
        'Admin only',
        'Dev second',
        'Dev first',
        'Dev unsorted'
      },
      resume.roles[0].highlights,
      'Every highlight in Sort_Order__c order'
    );
  }

  @isTest
  static void getResumeEngineerPersonaFiltersAndOrdersByPersonaSort() {
    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume('Engineer');
    Test.stopTest();

    Assert.areEqual('Engineer', resume.persona, 'Persona echoed');
    Assert.areEqual(
      new List<String>{ 'Locked', 'Dev first', 'Dev second', 'Dev unsorted' },
      resume.roles[0].highlights,
      'Locked row by Sort_Order__c, then Engineer order, blanks last'
    );
    Assert.areEqual(
      0,
      resume.roles[1].highlights.size(),
      'Past role has no Engineer highlight'
    );
  }

  @isTest
  static void getResumeArchitectPersonaUsesArchitectSort() {
    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(
      'Architect'
    );
    Test.stopTest();

    Assert.areEqual(
      new List<String>{ 'Locked', 'Dev second' },
      resume.roles[0].highlights,
      'Only Architect-tagged rows'
    );
  }

  @isTest
  static void getResumeSkillGroupsOrderByCategoryThenProficiency() {
    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(null);
    Test.stopTest();

    Assert.areEqual('Backend', resume.skillGroups[0].category, 'First group');
    Assert.areEqual(
      new List<String>{ 'Apex', 'SOQL Queries' },
      resume.skillGroups[0].skills,
      'Strongest first, display name when set'
    );
    Assert.areEqual('Frontend', resume.skillGroups[1].category, 'Second group');
  }

  @isTest
  static void getResumeSkillPriorityComesBeforeProficiency() {
    Skill__c apexSkill = [SELECT Id FROM Skill__c WHERE Name = 'Apex' LIMIT 1];
    Skill__c soqlSkill = [SELECT Id FROM Skill__c WHERE Name = 'SOQL' LIMIT 1];
    apexSkill.Proficiency__c = 5;
    apexSkill.Selection_Priority__c = '2';
    soqlSkill.Proficiency__c = 3;
    soqlSkill.Selection_Priority__c = '1';
    update new List<Skill__c>{ apexSkill, soqlSkill };

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(null);
    Test.stopTest();

    Assert.areEqual(
      new List<String>{ 'SOQL Queries', 'Apex' },
      resume.skillGroups[0].skills,
      'A skill I lead with prints before a higher rated one'
    );
  }

  @isTest
  static void getResumeCredentialsNewestFirst() {
    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(null);
    Test.stopTest();

    Assert.areEqual('Cert New', resume.certifications[0].name, 'Newest first');
    Assert.isNull(resume.certifications[0].detail, 'Certification detail');
    Assert.areEqual(
      Date.newInstance(2024, 6, 1),
      resume.certifications[0].dateValue,
      'Earned date'
    );
    Assert.areEqual('BSc', resume.education[0].name, 'Education name');
    Assert.areEqual(
      'Test University',
      resume.education[0].issuer,
      'School name'
    );
    Assert.areEqual(
      'Computer Science',
      resume.education[0].detail,
      'Field of study'
    );
  }

  @isTest
  static void getResumeNoOwnerContactReturnsNullHeader() {
    Contact owner = [SELECT Id FROM Contact WHERE Is_Portfolio_Owner__c = TRUE];
    owner.Is_Portfolio_Owner__c = false;
    update owner;

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(null);
    Test.stopTest();

    Assert.isNull(resume.header, 'No owner means no header');
    Assert.areEqual(3, resume.roles.size(), 'Roles still returned');
  }

  @isTest
  static void getHeaderAsGuestMatchesGetResumeHeader() {
    User guest = SiteGuestTestSupport.preparedGuest();
    ResumeController.Header header;
    ResumeController.ResumeData resume;

    Test.startTest();
    System.runAs(guest) {
      header = ResumeController.getHeader();
      resume = ResumeController.getResume('Architect');
    }
    Test.stopTest();

    Assert.isNotNull(header, 'My header is returned');
    Assert.areEqual(
      JSON.serialize(resume.header),
      JSON.serialize(header),
      'With no hero line set, getHeader returns exactly the header getResume returns'
    );
    Assert.areEqual('Test Owner', header.name, 'Header name');
    Assert.areEqual('Solution Architect', header.title, 'Header title');
  }

  @isTest
  static void getHeaderAsGuestSerializedResultHasNoContactDetails() {
    User guest = SiteGuestTestSupport.preparedGuest();
    String serialized;

    Test.startTest();
    System.runAs(guest) {
      serialized = JSON.serialize(ResumeController.getHeader());
    }
    Test.stopTest();

    Assert.isTrue(serialized.contains('Test Owner'), 'Owner header is present');
    Assert.isFalse(
      serialized.contains(SiteGuestTestSupport.OWNER_EMAIL),
      'No email address may reach a guest'
    );
    Assert.isFalse(
      serialized.contains(SiteGuestTestSupport.OWNER_PHONE),
      'No phone number may reach a guest'
    );
    Assert.isFalse(
      serialized.contains(SiteGuestTestSupport.OWNER_STREET),
      'No address may reach a guest'
    );
    Assert.isFalse(serialized.contains('@'), 'No email-like value at all');
  }

  @isTest
  static void getHeaderAsGuestReturnsTheTrimmedHeroLine() {
    Contact owner = [SELECT Id FROM Contact WHERE Is_Portfolio_Owner__c = TRUE];
    owner.Hero_Line__c = '  I build Salesforce platforms people can check for themselves.  ';
    update owner;
    User guest = SiteGuestTestSupport.preparedGuest();
    ResumeController.Header header;
    ResumeController.ResumeData resume;

    Test.startTest();
    System.runAs(guest) {
      header = ResumeController.getHeader();
      resume = ResumeController.getResume(null);
    }
    Test.stopTest();

    Assert.areEqual(
      'I build Salesforce platforms people can check for themselves.',
      header.heroLine,
      'The hero line comes back trimmed'
    );
    Assert.isNull(
      resume.header.heroLine,
      'The resume header does not carry the hero line'
    );
    Assert.areEqual('Test Owner', header.name, 'The rest of the header stays');
  }

  @isTest
  static void getHeaderBlankHeroLineReturnsNull() {
    Contact owner = [SELECT Id FROM Contact WHERE Is_Portfolio_Owner__c = TRUE];
    owner.Hero_Line__c = '   ';
    update owner;

    Test.startTest();
    ResumeController.Header header = ResumeController.getHeader();
    Test.stopTest();

    Assert.isNotNull(header, 'The header is still returned');
    Assert.isNull(header.heroLine, 'A blank hero line comes back null');
  }

  @isTest
  static void getHeaderAsGuestReturnsTheTrimmedValueSentence() {
    Contact owner = [SELECT Id FROM Contact WHERE Is_Portfolio_Owner__c = TRUE];
    owner.Value_Sentence__c = '  I design Salesforce solutions and build them end to end.  ';
    update owner;
    User guest = SiteGuestTestSupport.preparedGuest();
    ResumeController.Header header;
    ResumeController.ResumeData resume;

    Test.startTest();
    System.runAs(guest) {
      header = ResumeController.getHeader();
      resume = ResumeController.getResume(null);
    }
    Test.stopTest();

    Assert.areEqual(
      'I design Salesforce solutions and build them end to end.',
      header.valueSentence,
      'The value sentence comes back trimmed'
    );
    Assert.isNull(
      resume.header.valueSentence,
      'The resume header does not carry the value sentence'
    );
    Assert.areEqual('Test Owner', header.name, 'The rest of the header stays');
  }

  @isTest
  static void getHeaderBlankValueSentenceReturnsNull() {
    Contact owner = [SELECT Id FROM Contact WHERE Is_Portfolio_Owner__c = TRUE];
    owner.Value_Sentence__c = '   ';
    update owner;

    Test.startTest();
    ResumeController.Header header = ResumeController.getHeader();
    Test.stopTest();

    Assert.isNotNull(header, 'The header is still returned');
    Assert.isNull(
      header.valueSentence,
      'A blank value sentence comes back null'
    );
  }

  @isTest
  static void getHeaderNoOwnerContactReturnsNull() {
    Contact owner = [SELECT Id FROM Contact WHERE Is_Portfolio_Owner__c = TRUE];
    owner.Is_Portfolio_Owner__c = false;
    update owner;

    Test.startTest();
    ResumeController.Header header = ResumeController.getHeader();
    Test.stopTest();

    Assert.isNull(header, 'No owner means no header');
  }

  @isTest
  static void getResumeInvalidPersonaThrows() {
    Test.startTest();
    try {
      ResumeController.getResume('Manager');
      Assert.fail('Expected AuraHandledException');
    } catch (AuraHandledException e) {
      Assert.areEqual(
        ResumeController.INVALID_PERSONA_MESSAGE,
        e.getMessage(),
        'Readable message'
      );
    }
    Test.stopTest();
  }

  @isTest
  static void getResumeRefusesAdminAndDeveloper() {
    Test.startTest();
    for (String refused : new List<String>{ 'Admin', 'Developer' }) {
      try {
        ResumeController.getResume(refused);
        Assert.fail(refused + ' is not a public focus');
      } catch (AuraHandledException e) {
        Assert.areEqual(
          'Invalid persona. Valid values: Engineer, Architect, Consultant',
          e.getMessage(),
          'The message names the three focuses'
        );
      }
    }
    Test.stopTest();
  }

  @isTest
  static void getResumeAcceptsEachPublicFocus() {
    Test.startTest();
    for (
      String focus : new List<String>{ 'Engineer', 'Architect', 'Consultant' }
    ) {
      Assert.areEqual(
        focus,
        ResumeController.getResume(focus).persona,
        'Persona echoed for ' + focus
      );
    }
    Test.stopTest();
  }

  @isTest
  static void getResumeConsultantPersonaOrdersByConsultantSort() {
    List<Experience_Highlight__c> rows = [
      SELECT Id, Name
      FROM Experience_Highlight__c
      WHERE Name IN ('Dev first', 'Dev second')
    ];
    for (Experience_Highlight__c row : rows) {
      row.Persona_Tag__c = 'Consultant';
      row.Consultant_Sort_Order__c = row.Name == 'Dev first' ? 2 : 1;
    }
    update rows;

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(
      'Consultant'
    );
    Test.stopTest();

    Assert.areEqual(
      new List<String>{ 'Locked', 'Dev second', 'Dev first' },
      resume.roles[0].highlights,
      'Locked row first, then the Consultant order'
    );
  }

  private static Resume_Variant__c variant(
    String family,
    String type,
    String text,
    String priority,
    Boolean verified
  ) {
    return new Resume_Variant__c(
      Name = 'Variant ' + family + ' ' + type + ' ' + priority,
      Variant_Type__c = type,
      Title_Family__c = family,
      Text__c = text,
      Selection_Priority__c = priority,
      Is_Verified__c = verified,
      Visibility__c = 'Public'
    );
  }

  private static void setCareerObjective(String text) {
    Contact owner = [SELECT Id FROM Contact WHERE Is_Portfolio_Owner__c = TRUE];
    owner.Career_Objective__c = text;
    update owner;
  }

  @isTest
  static void getResumeSummaryComesFromTheFocusVariant() {
    setCareerObjective('Owner fallback.');
    insert new List<Resume_Variant__c>{
      variant('engineer', 'Summary', 'Engineer summary.', '1', true),
      variant('architect', 'Summary', ' Architect summary. ', '1', true),
      variant('consultant', 'Summary', 'Consultant summary.', '1', true)
    };

    Test.startTest();
    ResumeController.ResumeData engineer = ResumeController.getResume(
      'Engineer'
    );
    ResumeController.ResumeData architect = ResumeController.getResume(
      'Architect'
    );
    ResumeController.ResumeData consultant = ResumeController.getResume(
      'Consultant'
    );
    Test.stopTest();

    Assert.areEqual('Engineer summary.', engineer.summary, 'Engineer');
    Assert.areEqual('Architect summary.', architect.summary, 'Trimmed');
    Assert.areEqual('Consultant summary.', consultant.summary, 'Consultant');
  }

  @isTest
  static void getResumeSummaryFallsBackToTheCareerObjective() {
    setCareerObjective('  Owner fallback.  ');
    insert variant('engineer', 'Summary', 'Engineer summary.', '1', true);

    Test.startTest();
    ResumeController.ResumeData consultant = ResumeController.getResume(
      'Consultant'
    );
    ResumeController.ResumeData none = ResumeController.getResume(null);
    Test.stopTest();

    Assert.areEqual(
      'Owner fallback.',
      consultant.summary,
      'No Consultant variant, so the career objective'
    );
    Assert.areEqual(
      'Owner fallback.',
      none.summary,
      'No focus, so the career objective'
    );
  }

  @isTest
  static void getResumeSummaryIsNullWhenThereIsNothingToShow() {
    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(
      'Architect'
    );
    Test.stopTest();

    Assert.isNull(resume.summary, 'No variant and no career objective');
  }

  @isTest
  static void getResumeSummaryIgnoresVariantsThatAreNotPublicVerifiedSummaries() {
    setCareerObjective('Owner fallback.');
    Resume_Variant__c notPublic = variant(
      'engineer',
      'Summary',
      'Not public.',
      '1',
      true
    );
    notPublic.Visibility__c = null;
    insert new List<Resume_Variant__c>{
      variant('engineer', 'Summary', 'Not verified.', '1', false),
      notPublic,
      variant('engineer', 'Headline', 'A headline.', '1', true),
      variant('architect', 'Summary', 'Wrong focus.', '1', true),
      variant('engineer', 'Summary', '   ', '1', true)
    };

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume('Engineer');
    Test.stopTest();

    Assert.areEqual(
      'Owner fallback.',
      resume.summary,
      'Only a public verified Summary of the focus with text counts'
    );
  }

  @isTest
  static void getResumeSummaryTakesTheLowestSelectionPriority() {
    insert new List<Resume_Variant__c>{
      variant('engineer', 'Summary', 'Priority three.', '3', true),
      variant('engineer', 'Summary', 'Priority two.', '2', true),
      variant('engineer', 'Summary', 'No priority.', null, true)
    };

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume('Engineer');
    Test.stopTest();

    Assert.areEqual('Priority two.', resume.summary, 'Lowest priority wins');
  }

  @isTest
  static void getResumeHeadlineComesFromTheFocusVariant() {
    insert new List<Resume_Variant__c>{
      variant('engineer', 'Headline', 'Salesforce Engineer', '2', true),
      variant(
        'engineer',
        'Headline',
        ' Salesforce Engineer, Apex and LWC ',
        '1',
        true
      ),
      variant('architect', 'Headline', 'Platform Architect', '1', true),
      variant('architect', 'Summary', 'Architect summary.', '1', true)
    };

    Test.startTest();
    ResumeController.ResumeData engineer = ResumeController.getResume(
      'Engineer'
    );
    ResumeController.ResumeData architect = ResumeController.getResume(
      'Architect'
    );
    ResumeController.ResumeData consultant = ResumeController.getResume(
      'Consultant'
    );
    ResumeController.ResumeData none = ResumeController.getResume(null);
    Test.stopTest();

    Assert.areEqual(
      'Salesforce Engineer, Apex and LWC',
      engineer.headline,
      'Lowest priority wins and the text is trimmed'
    );
    Assert.areEqual('Platform Architect', architect.headline, 'Architect');
    Assert.areEqual(
      'Architect summary.',
      architect.summary,
      'A Summary and a Headline of one focus do not mix'
    );
    Assert.isNull(consultant.headline, 'No Consultant headline');
    Assert.isNull(none.headline, 'No focus, no headline');
  }

  @isTest
  static void getResumeHeadlineIgnoresVariantsThatAreNotPublicVerifiedHeadlines() {
    Resume_Variant__c notPublic = variant(
      'engineer',
      'Headline',
      'Not public.',
      '1',
      true
    );
    notPublic.Visibility__c = null;
    insert new List<Resume_Variant__c>{
      variant('engineer', 'Headline', 'Not verified.', '1', false),
      notPublic,
      variant('engineer', 'Summary', 'A summary.', '1', true),
      variant('architect', 'Headline', 'Wrong focus.', '1', true),
      variant('engineer', 'Headline', '   ', '1', true)
    };

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume('Engineer');
    Test.stopTest();

    Assert.isNull(
      resume.headline,
      'Only a public verified Headline of the focus with text counts'
    );
  }

  @isTest
  static void getResumeSummaryIsKeptForTheGuest() {
    insert variant('architect', 'Summary', 'Architect summary.', '1', true);
    User guest = SiteGuestTestSupport.preparedGuest();
    ResumeController.ResumeData resume;

    Test.startTest();
    System.runAs(guest) {
      resume = ResumeController.getResume('Architect');
    }
    Test.stopTest();

    Assert.areEqual(
      'Architect summary.',
      resume.summary,
      'The guest has no access to the variants, the read is in system mode'
    );
  }

  private static final String VERIFY_URL = 'https://trailhead.salesforce.com/en/credentials/certification-detail-print/?searchString=abc+def+ghi';
  private static final Set<String> ROLE_KEYS = new Set<String>{
    'key',
    'title',
    'employer',
    'startDate',
    'endDate',
    'isCurrent',
    'isPartTime',
    'highlights'
  };
  private static final Set<String> SCHOOL_KEYS = new Set<String>{
    'key',
    'school',
    'credential',
    'fieldOfStudy',
    'completedDate'
  };
  private static final Set<String> CERTIFICATION_KEYS = new Set<String>{
    'id',
    'name',
    'issuer',
    'earnedDate',
    'badgeFile'
  };

  @isTest
  static void getResumeRetiredCertificationIsFlagged() {
    Certification__c old = [
      SELECT Id
      FROM Certification__c
      WHERE Name = 'Cert Old'
    ];
    old.Is_Retired__c = true;
    update old;

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(null);
    Test.stopTest();

    Assert.areEqual('Cert New', resume.certifications[0].name, 'Newest first');
    Assert.isFalse(resume.certifications[0].isRetired, 'Current cert');
    Assert.areEqual('Cert Old', resume.certifications[1].name, 'Older next');
    Assert.isTrue(resume.certifications[1].isRetired, 'Retired cert');
    Assert.isFalse(resume.education[0].isRetired, 'Education is never retired');
  }

  @isTest
  static void getResumeVerificationUrlReturnedExactlyWithPlusSigns() {
    ResumeController.configOverride = new Portfolio_Config__mdt(
      DeveloperName = 'Test_Config',
      Credential_Verification_URL__c = VERIFY_URL
    );

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(null);
    Test.stopTest();

    Assert.areEqual(
      VERIFY_URL,
      resume.credentialVerificationUrl,
      'Stored value comes back unchanged, plus signs included'
    );
  }

  @isTest
  static void getResumeVerificationUrlNullWhenBlank() {
    ResumeController.configOverride = new Portfolio_Config__mdt(
      DeveloperName = 'Test_Config',
      Credential_Verification_URL__c = '   '
    );

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(null);
    Test.stopTest();

    Assert.isNull(
      resume.credentialVerificationUrl,
      'A blank value means no link'
    );
  }

  @isTest
  static void getResumeVerificationUrlMatchesOrgRecordWhenNoOverride() {
    String expected;
    Portfolio_Config__mdt first;
    for (
      Portfolio_Config__mdt record : Portfolio_Config__mdt.getAll().values()
    ) {
      if (
        first == null ||
        record.DeveloperName.compareTo(first.DeveloperName) < 0
      ) {
        first = record;
      }
    }
    if (
      first != null && String.isNotBlank(first.Credential_Verification_URL__c)
    ) {
      expected = first.Credential_Verification_URL__c;
    }

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(null);
    Test.stopTest();

    Assert.areEqual(
      expected,
      resume.credentialVerificationUrl,
      'Null when the org has no record or no value, else the first record by name'
    );
  }

  @isTest
  static void getTimelineAsGuestReturnsWorkAndEducation() {
    User guest = SiteGuestTestSupport.preparedGuest();
    ResumeController.Timeline timeline;

    Test.startTest();
    System.runAs(guest) {
      timeline = ResumeController.getTimeline();
    }
    Test.stopTest();

    Assert.areEqual(3, timeline.work.size(), 'Every role is returned');
    Assert.areEqual('Test Employer', timeline.work[0].employer, 'Employer');
    Assert.areEqual(
      Date.newInstance(2024, 1, 1),
      timeline.work[0].startDate,
      'Start date'
    );
    Assert.isNotNull(timeline.work[0].key, 'Each role has a key');
    Assert.areEqual(1, timeline.education.size(), 'One school');
    Assert.areEqual(
      'Test University',
      timeline.education[0].school,
      'School name'
    );
    Assert.areEqual('BSc', timeline.education[0].credential, 'Credential');
    Assert.areEqual(
      'Computer Science',
      timeline.education[0].fieldOfStudy,
      'Field of study'
    );
    Assert.areEqual(
      Date.newInstance(2015, 5, 1),
      timeline.education[0].completedDate,
      'Completion date'
    );
  }

  @isTest
  static void getTimelineRolesCurrentThenNewestStart() {
    setStartDatesAgainstEndDates();

    Test.startTest();
    ResumeController.Timeline timeline = ResumeController.getTimeline();
    Test.stopTest();

    Assert.areEqual('Current Role', timeline.work[0].title, 'Current first');
    Assert.isTrue(timeline.work[0].isCurrent, 'Current flag');
    Assert.isNull(timeline.work[0].endDate, 'Current role has no end');
    Assert.areEqual(
      'Older Role',
      timeline.work[1].title,
      'Newest start next, though it ended earlier'
    );
    Assert.isFalse(timeline.work[1].isCurrent, 'Past role is not current');
    Assert.areEqual('Past Role', timeline.work[2].title, 'Oldest start last');
  }

  @isTest
  static void getTimelineSchoolsNewestFirst() {
    Contact owner = [SELECT Id FROM Contact WHERE Is_Portfolio_Owner__c = TRUE];
    Account school = [SELECT Id FROM Account WHERE Name = 'Test University'];
    insert new Education__c(
      Name = 'MSc',
      Contact__c = owner.Id,
      Issuer__c = school.Id,
      Graduation_Date__c = Date.newInstance(2019, 12, 1),
      Field_of_Study__c = 'Information Systems'
    );

    Test.startTest();
    ResumeController.Timeline timeline = ResumeController.getTimeline();
    Test.stopTest();

    Assert.areEqual(2, timeline.education.size(), 'Two schools');
    Assert.areEqual('MSc', timeline.education[0].credential, 'Newest first');
    Assert.areEqual('BSc', timeline.education[1].credential, 'Oldest last');
  }

  @isTest
  static void getTimelineAsGuestHasNoContactDetailsAndFixedShape() {
    User guest = SiteGuestTestSupport.preparedGuest();
    String serialized;

    Test.startTest();
    System.runAs(guest) {
      serialized = JSON.serialize(ResumeController.getTimeline());
    }
    Test.stopTest();

    Assert.isFalse(
      serialized.contains(SiteGuestTestSupport.OWNER_EMAIL),
      'No email address may reach a guest'
    );
    Assert.isFalse(
      serialized.contains(SiteGuestTestSupport.OWNER_PHONE),
      'No phone number may reach a guest'
    );
    Assert.isFalse(
      serialized.contains(SiteGuestTestSupport.OWNER_STREET),
      'No address may reach a guest'
    );
    Assert.isFalse(serialized.contains('@'), 'No email-like value at all');
    Assert.isFalse(serialized.contains('Owner'), 'No Owner_* value');

    Map<String, Object> payload = (Map<String, Object>) JSON.deserializeUntyped(
      serialized
    );
    Assert.areEqual(
      new Set<String>{
        'work',
        'education',
        'certifications',
        'verificationUrl',
        'tabLimit',
        'salesforceStartYear'
      },
      payload.keySet(),
      'Only the three lists, the verification link, the tab limit and the start year'
    );
    for (Object entry : (List<Object>) payload.get('certifications')) {
      Assert.areEqual(
        CERTIFICATION_KEYS,
        ((Map<String, Object>) entry).keySet(),
        'Certification carries only its id, name, issuer and earned date'
      );
    }
    for (Object role : (List<Object>) payload.get('work')) {
      Assert.areEqual(
        ROLE_KEYS,
        ((Map<String, Object>) role).keySet(),
        'Role carries only the timeline fields'
      );
    }
    for (Object entry : (List<Object>) payload.get('education')) {
      Assert.areEqual(
        SCHOOL_KEYS,
        ((Map<String, Object>) entry).keySet(),
        'School carries only the timeline fields'
      );
    }
  }

  @isTest
  static void getTimelineEmptyReturnsEmptyLists() {
    delete [SELECT Id FROM Experience__c];
    delete [SELECT Id FROM Education__c];

    Test.startTest();
    ResumeController.Timeline timeline = ResumeController.getTimeline();
    Test.stopTest();

    Assert.isNotNull(timeline.work, 'Work list is never null');
    Assert.isNotNull(timeline.education, 'Education list is never null');
    Assert.areEqual(0, timeline.work.size(), 'No roles');
    Assert.areEqual(0, timeline.education.size(), 'No schools');
  }

  @isTest
  static void getTimelineEmptyCertificationsIsAnEmptyList() {
    delete [SELECT Id FROM Certification__c];

    Test.startTest();
    ResumeController.Timeline timeline = ResumeController.getTimeline();
    Test.stopTest();

    Assert.isNotNull(
      timeline.certifications,
      'Certification list is never null'
    );
    Assert.areEqual(0, timeline.certifications.size(), 'No certifications');
  }

  @isTest
  static void getTimelineAsGuestListsCurrentCertificationsNewestFirst() {
    Contact owner = [SELECT Id FROM Contact WHERE Is_Portfolio_Owner__c = TRUE];
    Account issuer = [SELECT Id FROM Account WHERE Name = 'Test Issuer'];
    insert new Certification__c(
      Is_Verified__c = true,
      Name = 'Cert Retired',
      Contact__c = owner.Id,
      Issuer__c = issuer.Id,
      Earned_Date__c = Date.newInstance(2025, 1, 1),
      Is_Retired__c = true
    );
    User guest = SiteGuestTestSupport.preparedGuest();
    ResumeController.Timeline timeline;

    Test.startTest();
    System.runAs(guest) {
      timeline = ResumeController.getTimeline();
    }
    Test.stopTest();

    Assert.areEqual(
      2,
      timeline.certifications.size(),
      'Only current certifications, the retired one stays on the resume'
    );
    Assert.areEqual(
      'Cert New',
      timeline.certifications[0].name,
      'Newest first'
    );
    Assert.areEqual(
      'Test Issuer',
      timeline.certifications[0].issuer,
      'Issuer name'
    );
    Assert.areEqual(
      Date.newInstance(2024, 6, 1),
      timeline.certifications[0].earnedDate,
      'Earned date'
    );
    Assert.isNotNull(timeline.certifications[0].id, 'Each entry has an id');
    Assert.areEqual('Cert Old', timeline.certifications[1].name, 'Older next');
  }

  @isTest
  static void getTimelineVerificationUrlReturnedExactlyWithPlusSigns() {
    ResumeController.configOverride = new Portfolio_Config__mdt(
      DeveloperName = 'Test_Config',
      Credential_Verification_URL__c = VERIFY_URL
    );

    Test.startTest();
    ResumeController.Timeline timeline = ResumeController.getTimeline();
    Test.stopTest();

    Assert.areEqual(
      VERIFY_URL,
      timeline.verificationUrl,
      'Stored value comes back unchanged, plus signs included'
    );
  }

  @isTest
  static void getTimelineVerificationUrlNullWhenBlank() {
    ResumeController.configOverride = new Portfolio_Config__mdt(
      DeveloperName = 'Test_Config',
      Credential_Verification_URL__c = ''
    );

    Test.startTest();
    ResumeController.Timeline timeline = ResumeController.getTimeline();
    Test.stopTest();

    Assert.isNull(timeline.verificationUrl, 'A blank value means no link');
  }

  @isTest
  static void getTimelineTabLimitIsTheDefaultWhenTheSettingIsMissing() {
    PortfolioSettings.overrides.put('Timeline_Tab_Limit', null);

    Test.startTest();
    ResumeController.Timeline timeline = ResumeController.getTimeline();
    Test.stopTest();

    Assert.areEqual(
      ResumeController.DEFAULT_TIMELINE_TAB_LIMIT,
      timeline.tabLimit,
      'Five entries per tab when no setting is there'
    );
  }

  @isTest
  static void getTimelineTabLimitReadsTheSetting() {
    PortfolioSettings.overrideNumber('Timeline_Tab_Limit', 3);

    Test.startTest();
    ResumeController.Timeline timeline = ResumeController.getTimeline();
    Test.stopTest();

    Assert.areEqual(3, timeline.tabLimit, 'The configured value');
  }

  @isTest
  static void getTimelineTabLimitIgnoresAValueOutsideItsRange() {
    PortfolioSettings.overrides.put(
      'Timeline_Tab_Limit',
      new Portfolio_Setting__mdt(
        DeveloperName = 'Timeline_Tab_Limit',
        Number_Value__c = 0,
        Min_Value__c = 1,
        Max_Value__c = 50
      )
    );

    Test.startTest();
    ResumeController.Timeline timeline = ResumeController.getTimeline();
    Test.stopTest();

    Assert.areEqual(
      ResumeController.DEFAULT_TIMELINE_TAB_LIMIT,
      timeline.tabLimit,
      'A value below its minimum falls back to five'
    );
  }

  @isTest
  static void getTimelineStartYearIsTheDefaultWhenTheSettingIsMissing() {
    PortfolioSettings.overrides.put('Salesforce_Start_Year', null);

    Test.startTest();
    ResumeController.Timeline timeline = ResumeController.getTimeline();
    Test.stopTest();

    Assert.areEqual(
      ResumeController.DEFAULT_SALESFORCE_START_YEAR,
      timeline.salesforceStartYear,
      'The code default when no setting is there'
    );
  }

  @isTest
  static void getTimelineStartYearReadsTheSetting() {
    PortfolioSettings.overrideNumber('Salesforce_Start_Year', 2018);

    Test.startTest();
    ResumeController.Timeline timeline = ResumeController.getTimeline();
    Test.stopTest();

    Assert.areEqual(2018, timeline.salesforceStartYear, 'The configured year');
  }

  @isTest
  static void getTimelineStartYearIgnoresAValueOutsideItsRange() {
    PortfolioSettings.overrides.put(
      'Salesforce_Start_Year',
      new Portfolio_Setting__mdt(
        DeveloperName = 'Salesforce_Start_Year',
        Number_Value__c = 1900,
        Min_Value__c = 1999,
        Max_Value__c = 2100
      )
    );

    Test.startTest();
    ResumeController.Timeline timeline = ResumeController.getTimeline();
    Test.stopTest();

    Assert.areEqual(
      ResumeController.DEFAULT_SALESFORCE_START_YEAR,
      timeline.salesforceStartYear,
      'A year below its minimum falls back to the code default'
    );
  }

  private static void tagSkills(String apexTags, String soqlTags) {
    Map<String, Skill__c> skillsByName = new Map<String, Skill__c>();
    for (Skill__c skill : [
      SELECT Id, Name
      FROM Skill__c
      WHERE Name IN ('Apex', 'SOQL')
    ]) {
      skillsByName.put(skill.Name, skill);
    }
    skillsByName.get('Apex').Persona_Tag__c = apexTags;
    skillsByName.get('SOQL').Persona_Tag__c = soqlTags;
    update skillsByName.values();
  }

  @isTest
  static void getResumePersonaKeepsTaggedAndUntaggedSkills() {
    tagSkills('Engineer;Architect', 'Consultant');

    Test.startTest();
    ResumeController.ResumeData engineer = ResumeController.getResume(
      'Engineer'
    );
    ResumeController.ResumeData consultant = ResumeController.getResume(
      'Consultant'
    );
    Test.stopTest();

    Assert.areEqual(2, engineer.skillGroups.size(), 'Two groups');
    Assert.areEqual(
      new List<String>{ 'Apex' },
      engineer.skillGroups[0].skills,
      'The skill tagged Engineer, not the one tagged Consultant'
    );
    Assert.areEqual(
      new List<String>{ 'LWC' },
      engineer.skillGroups[1].skills,
      'The untagged skill shows under every persona'
    );
    Assert.areEqual(
      new List<String>{ 'SOQL Queries' },
      consultant.skillGroups[0].skills,
      'The skill tagged Consultant only'
    );
    Assert.areEqual(
      new List<String>{ 'LWC' },
      consultant.skillGroups[1].skills,
      'The untagged skill again'
    );
  }

  @isTest
  static void getResumePersonaDropsAGroupWithNoSkillLeft() {
    tagSkills('Engineer', 'Consultant');

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(
      'Architect'
    );
    Test.stopTest();

    Assert.areEqual(1, resume.skillGroups.size(), 'Backend has nothing left');
    Assert.areEqual(
      'Frontend',
      resume.skillGroups[0].category,
      'Only the untagged skill group'
    );
  }

  @isTest
  static void getResumeNoPersonaKeepsEveryTaggedSkill() {
    tagSkills('Engineer', 'Consultant');

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume('  ');
    Test.stopTest();

    Assert.areEqual(
      new List<String>{ 'Apex', 'SOQL Queries' },
      resume.skillGroups[0].skills,
      'No persona means every skill, whatever its tags'
    );
    Assert.areEqual(
      new List<String>{ 'LWC' },
      resume.skillGroups[1].skills,
      'And the untagged one'
    );
  }

  private static ResumeController.TimelineRole timelineRole(
    ResumeController.Timeline timeline,
    String title
  ) {
    for (ResumeController.TimelineRole role : timeline.work) {
      if (role.title == title) {
        return role;
      }
    }
    Assert.fail('No timeline role titled ' + title);
    return null;
  }

  @isTest
  static void getTimelineIsPartTimeIsFalseByDefaultAndTrueWhenChecked() {
    update new Experience__c(
      Id = [SELECT Id FROM Experience__c WHERE Name = 'Past Role']
      .Id,
      Is_Part_Time__c = true
    );
    User guest = SiteGuestTestSupport.preparedGuest();
    ResumeController.Timeline timeline;

    Test.startTest();
    System.runAs(guest) {
      timeline = ResumeController.getTimeline();
    }
    Test.stopTest();

    Assert.isTrue(
      timelineRole(timeline, 'Past Role').isPartTime,
      'A checked role is part time'
    );
    Assert.areEqual(
      false,
      timelineRole(timeline, 'Current Role').isPartTime,
      'An unchecked role is false, never null'
    );
    Assert.areEqual(
      false,
      timelineRole(timeline, 'Older Role').isPartTime,
      'The other unchecked role is false, never null'
    );
  }

  @isTest
  static void getResumeRoleIsPartTimeIsFalseByDefaultAndTrueWhenChecked() {
    update new Experience__c(
      Id = [SELECT Id FROM Experience__c WHERE Name = 'Past Role']
      .Id,
      Is_Part_Time__c = true
    );

    ResumeController.ResumeData resume = ResumeController.getResume(null);

    Integer partTime = 0;
    for (ResumeController.Role role : resume.roles) {
      Assert.isNotNull(role.isPartTime, 'isPartTime is never null');
      if (role.title == 'Past Role') {
        Assert.isTrue(role.isPartTime, 'A checked role is part time');
      } else {
        Assert.isFalse(role.isPartTime, role.title + ' is not part time');
      }
      if (role.isPartTime) {
        partTime++;
      }
    }
    Assert.areEqual(1, partTime, 'Only the checked role is part time');
  }

  @isTest
  static void getTimelineHighlightsAreCappedAtThreeInSortOrder() {
    User guest = SiteGuestTestSupport.preparedGuest();
    ResumeController.Timeline timeline;

    Test.startTest();
    System.runAs(guest) {
      timeline = ResumeController.getTimeline();
    }
    Test.stopTest();

    Assert.areEqual(
      new List<String>{ 'Locked', 'Admin only', 'Dev second' },
      timelineRole(timeline, 'Current Role').highlights,
      'The first three of five, by Sort_Order__c, whatever the persona tag'
    );
    Assert.areEqual(
      ResumeController.TIMELINE_HIGHLIGHT_CAP,
      timelineRole(timeline, 'Current Role').highlights.size(),
      'The cap'
    );
  }

  @isTest
  static void getTimelineHighlightUsesTimelineTextWhenSetAndDescriptionOtherwise() {
    Experience_Highlight__c locked = [
      SELECT Id
      FROM Experience_Highlight__c
      WHERE Name = 'Locked'
    ];
    locked.Timeline_Text__c = '  Short locked line  ';
    Experience_Highlight__c blank = [
      SELECT Id
      FROM Experience_Highlight__c
      WHERE Name = 'Admin only'
    ];
    blank.Timeline_Text__c = '   ';
    update new List<Experience_Highlight__c>{ locked, blank };
    User guest = SiteGuestTestSupport.preparedGuest();
    ResumeController.Timeline timeline;

    Test.startTest();
    System.runAs(guest) {
      timeline = ResumeController.getTimeline();
    }
    Test.stopTest();

    Assert.areEqual(
      new List<String>{ 'Short locked line', 'Admin only', 'Dev second' },
      timelineRole(timeline, 'Current Role').highlights,
      'Timeline_Text__c when set, Description__c when blank'
    );
  }

  @isTest
  static void getTimelineRoleWithNoHighlightsGetsAnEmptyList() {
    delete [SELECT Id FROM Experience_Highlight__c];

    Test.startTest();
    ResumeController.Timeline timeline = ResumeController.getTimeline();
    Test.stopTest();

    for (ResumeController.TimelineRole role : timeline.work) {
      Assert.isNotNull(role.highlights, 'Never null');
      Assert.isTrue(role.highlights.isEmpty(), 'No highlights');
    }
  }

  @isTest
  static void getTimelineRoleEndedBeforeTheStartYearGetsNoHighlights() {
    PortfolioSettings.overrideNumber('Salesforce_Start_Year', 2022);
    insert new Experience_Highlight__c(
      Is_Verified__c = true,
      Name = 'Older work',
      Experience__c = [SELECT Id FROM Experience__c WHERE Name = 'Older Role']
      .Id,
      Description__c = 'Older work',
      Persona_Tag__c = 'Admin',
      Sort_Order__c = 1
    );

    Test.startTest();
    ResumeController.Timeline timeline = ResumeController.getTimeline();
    Test.stopTest();

    Assert.isTrue(
      timelineRole(timeline, 'Older Role').highlights.isEmpty(),
      'Ended in 2020, before 2022, so no highlights though it has one'
    );
    Assert.areEqual(
      new List<String>{ 'Past work' },
      timelineRole(timeline, 'Past Role').highlights,
      'Ended in 2023, so it keeps its highlight'
    );
    Assert.areEqual(
      3,
      timelineRole(timeline, 'Current Role').highlights.size(),
      'A current role has not ended'
    );
  }

  @isTest
  static void getTimelineRoleEndedInTheStartYearKeepsItsHighlights() {
    PortfolioSettings.overrideNumber('Salesforce_Start_Year', 2023);

    Test.startTest();
    ResumeController.Timeline timeline = ResumeController.getTimeline();
    Test.stopTest();

    Assert.areEqual(
      new List<String>{ 'Past work' },
      timelineRole(timeline, 'Past Role').highlights,
      'Ended 2023-12-31 in the start year, which is not before it'
    );
  }

  @isTest
  static void getTimelineCertificationBadgeFileIsTheFieldOrNull() {
    update new Certification__c(
      Is_Verified__c = true,
      Id = [SELECT Id FROM Certification__c WHERE Name = 'Cert New']
      .Id,
      Badge_File__c = ' cert-new.webp '
    );
    User guest = SiteGuestTestSupport.preparedGuest();
    ResumeController.Timeline timeline;

    Test.startTest();
    System.runAs(guest) {
      timeline = ResumeController.getTimeline();
    }
    Test.stopTest();

    Assert.areEqual('Cert New', timeline.certifications[0].name, 'Newest');
    Assert.areEqual(
      'cert-new.webp',
      timeline.certifications[0].badgeFile,
      'The file name, trimmed'
    );
    Assert.isNull(
      timeline.certifications[1].badgeFile,
      'Null when the field is blank'
    );
  }

  /**
   * getResume does not read the timeline only fields. The badge file and the short highlight
   * text are set to values and the serialized resume must not change by a character. Its role
   * shape gained isPartTime, which the resume needs to order its roles, and its credential
   * shape is what it was before the timeline additions.
   */
  @isTest
  static void getResumeIsUnchangedByTheTimelineFields() {
    String before = JSON.serialize(ResumeController.getResume(null));

    update new Certification__c(
      Is_Verified__c = true,
      Id = [SELECT Id FROM Certification__c WHERE Name = 'Cert New']
      .Id,
      Badge_File__c = 'cert-new.webp'
    );
    List<Experience_Highlight__c> rows = [
      SELECT Id
      FROM Experience_Highlight__c
    ];
    for (Experience_Highlight__c row : rows) {
      row.Timeline_Text__c = 'Short';
    }
    update rows;

    String after = JSON.serialize(ResumeController.getResume(null));
    Assert.areEqual(before, after, 'getResume output is byte for byte equal');

    Map<String, Object> payload = (Map<String, Object>) JSON.deserializeUntyped(
      after
    );
    Assert.areEqual(
      new Set<String>{
        'persona',
        'summary',
        'headline',
        'header',
        'roles',
        'projects',
        'skillGroups',
        'certifications',
        'education',
        'credentialVerificationUrl'
      },
      payload.keySet(),
      'Resume top level keys'
    );
    for (Object role : (List<Object>) payload.get('roles')) {
      Assert.areEqual(
        new Set<String>{
          'id',
          'title',
          'employer',
          'startDate',
          'endDate',
          'isCurrent',
          'isRemote',
          'isPartTime',
          'highlights'
        },
        ((Map<String, Object>) role).keySet(),
        'Resume role keys'
      );
    }
    for (Object entry : (List<Object>) payload.get('certifications')) {
      Assert.areEqual(
        new Set<String>{ 'name', 'issuer', 'dateValue', 'detail', 'isRetired' },
        ((Map<String, Object>) entry).keySet(),
        'Resume credential keys'
      );
    }
    Assert.isFalse(
      after.contains('Short'),
      'Timeline_Text__c never reaches it'
    );
    Assert.isFalse(
      after.contains('cert-new.webp'),
      'Badge_File__c never reaches it'
    );
  }

  private static Project__c resumeProject(String name, Integer place) {
    return new Project__c(
      Name = name,
      Sort_Order__c = 1,
      Status__c = 'Live – In Production',
      Is_Verified__c = true,
      Resume_Sort__c = place,
      Resume_Text__c = name + ' line\r\n\n  Its second line ',
      Live_URL__c = 'https://example.com/' + name.toLowerCase()
    );
  }

  @isTest
  static void getResumeAsGuestListsTheProjectsInOrderOnEveryFocus() {
    insert new List<Project__c>{
      resumeProject('Second', 2),
      resumeProject('First', 1)
    };
    User guest = SiteGuestTestSupport.preparedGuest();
    List<ResumeController.ResumeData> resumes = new List<ResumeController.ResumeData>();

    Test.startTest();
    System.runAs(guest) {
      for (
        String persona : new List<String>{
          'Engineer',
          'Architect',
          'Consultant'
        }
      ) {
        resumes.add(ResumeController.getResume(persona));
      }
    }
    Test.stopTest();

    Assert.areEqual(3, resumes.size(), 'Three focuses');
    for (ResumeController.ResumeData resume : resumes) {
      Assert.areEqual(2, resume.projects.size(), 'Both on ' + resume.persona);
      Assert.areEqual('First', resume.projects[0].name, 'Lowest sort first');
      Assert.areEqual(
        new List<String>{ 'First line', 'Its second line' },
        resume.projects[0].highlights,
        'One bullet a line, blank lines left out'
      );
      Assert.areEqual(
        'https://example.com/first',
        resume.projects[0].url,
        'Its page'
      );
      Assert.areEqual('Second', resume.projects[1].name, 'Then the next');
    }
  }

  @isTest
  static void getResumeLeavesOutProjectsNotSetForTheResume() {
    Project__c unverified = resumeProject('Unverified', 1);
    unverified.Is_Verified__c = false;
    Project__c unsorted = resumeProject('Unsorted', null);
    Project__c noText = resumeProject('Silent', 2);
    noText.Resume_Text__c = null;
    Project__c unlisted = resumeProject('Unlisted', 3);
    unlisted.Status__c = null;
    insert new List<Project__c>{ unverified, unsorted, noText, unlisted };

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(null);
    Test.stopTest();

    Assert.areEqual(
      0,
      resume.projects.size(),
      'An empty list, never null: ' + JSON.serialize(resume.projects)
    );
  }

  @isTest
  static void getResumeProjectHeadingReplacesTheName() {
    Project__c headed = resumeProject('Plain', 1);
    headed.Resume_Heading__c = ' Plain (Open Source) ';
    Project__c blank = resumeProject('Unheaded', 2);
    blank.Resume_Heading__c = ' ';
    insert new List<Project__c>{ headed, blank };

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(null);
    Test.stopTest();

    Assert.areEqual(
      'Plain (Open Source)',
      resume.projects[0].name,
      'The heading, trimmed'
    );
    Assert.areEqual(
      'Unheaded',
      resume.projects[1].name,
      'The name when there is no heading'
    );
  }

  @isTest
  static void getResumePrintsAtMostThreeProjects() {
    List<Project__c> projects = new List<Project__c>();
    for (Integer i = 1; i <= 5; i++) {
      projects.add(resumeProject('Project' + i, i));
    }
    insert projects;

    Test.startTest();
    ResumeController.ResumeData resume = ResumeController.getResume(null);
    Test.stopTest();

    Assert.areEqual(3, resume.projects.size(), 'No more than three');
    Assert.areEqual('Project3', resume.projects[2].name, 'The first three');
  }

  @isTest
  static void getResumeKeepsTwoHighlightsThatShareAnOrder() {
    Experience__c role = [
      SELECT Id
      FROM Experience__c
      WHERE Name = 'Current Role'
      LIMIT 1
    ];
    insert new List<Experience_Highlight__c>{
      new Experience_Highlight__c(
        Is_Verified__c = true,
        Name = 'Twin one',
        Experience__c = role.Id,
        Description__c = 'Twin one',
        Persona_Tag__c = 'Engineer',
        Sort_Order__c = 90,
        Engineer_Sort_Order__c = 90,
        Lock_Sort_Across_Personas__c = false
      ),
      new Experience_Highlight__c(
        Is_Verified__c = true,
        Name = 'Twin two',
        Experience__c = role.Id,
        Description__c = 'Twin two',
        Persona_Tag__c = 'Engineer',
        Sort_Order__c = 90,
        Engineer_Sort_Order__c = 90,
        Lock_Sort_Across_Personas__c = false
      )
    };

    Test.startTest();
    ResumeController.ResumeData byPersona = ResumeController.getResume(
      'Engineer'
    );
    ResumeController.ResumeData everyone = ResumeController.getResume(null);
    Test.stopTest();

    for (
      ResumeController.ResumeData resume : new List<ResumeController.ResumeData>{
        byPersona,
        everyone
      }
    ) {
      Set<String> shown = new Set<String>(resume.roles[0].highlights);
      Assert.isTrue(shown.contains('Twin one'), 'The first twin is listed');
      Assert.isTrue(shown.contains('Twin two'), 'The second twin is listed');
    }
  }
}
