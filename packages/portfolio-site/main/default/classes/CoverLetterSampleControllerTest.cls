/**
 * @description       : Tests for CoverLetterSampleController. Custom metadata cannot be inserted
 *                      in a test, so the shipped records are the fixture for the real read and
 *                      an override list stands in for the active filter. The guest test runs as
 *                      the real Portfolio1 site guest user with Portfolio_Guest.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/04/2026
 **/
@isTest
private class CoverLetterSampleControllerTest {
  private static final Integer FIELD_LIMIT = 120;
  private static final Integer POSTING_LIMIT = 12000;

  private static Cover_Letter_Sample__mdt record(
    String name,
    Decimal sortOrder,
    Boolean active
  ) {
    return new Cover_Letter_Sample__mdt(
      DeveloperName = name,
      MasterLabel = name,
      Company__c = 'Company ' + name,
      Job_Title__c = 'Title ' + name,
      Posting__c = 'Posting ' + name,
      Sort_Order__c = sortOrder,
      Is_Active__c = active
    );
  }

  @isTest
  static void shippedExamplesComeInOrderWithTheirFullPosting() {
    Test.startTest();
    List<CoverLetterSampleController.Sample> samples = CoverLetterSampleController.getSamples();
    Test.stopTest();

    Assert.areEqual(4, samples.size(), 'Four examples ship');
    for (Integer i = 0; i < samples.size(); i++) {
      CoverLetterSampleController.Sample sample = samples[i];
      Assert.areEqual(i + 1, sample.sortOrder, 'Sort order runs 1 to 4');
      Assert.isFalse(String.isBlank(sample.label), 'Each has button text');
      Assert.isFalse(String.isBlank(sample.company), 'Each has a company');
      Assert.isFalse(String.isBlank(sample.jobTitle), 'Each has a job title');
      Assert.isTrue(
        sample.company.length() <= FIELD_LIMIT &&
          sample.jobTitle.length() <= FIELD_LIMIT,
        'Company and title fit their boxes'
      );
      Assert.isTrue(
        sample.posting.length() > 255,
        'The posting is not cut at 255 characters'
      );
      Assert.isTrue(
        sample.posting.length() <= POSTING_LIMIT,
        'The posting fits the description box'
      );
    }
  }

  @isTest
  static void inactiveExamplesAreLeftOut() {
    CoverLetterSampleController.samplesOverride = new List<Cover_Letter_Sample__mdt>{
      record('Shown', 1, true),
      record('Hidden', 2, false)
    };
    List<CoverLetterSampleController.Sample> samples = CoverLetterSampleController.getSamples();

    Assert.areEqual(1, samples.size(), 'The inactive example is left out');
    Assert.areEqual('Shown', samples[0].id, 'The active example stays');
    Assert.areEqual('Company Shown', samples[0].company, 'Company carried');
    Assert.areEqual('Title Shown', samples[0].jobTitle, 'Title carried');
    Assert.areEqual('Posting Shown', samples[0].posting, 'Posting carried');
  }

  @isTest
  static void aBlankSortOrderStaysBlank() {
    CoverLetterSampleController.samplesOverride = new List<Cover_Letter_Sample__mdt>{
      record('Unordered', null, true)
    };
    List<CoverLetterSampleController.Sample> samples = CoverLetterSampleController.getSamples();

    Assert.areEqual(1, samples.size(), 'The record is returned');
    Assert.isNull(samples[0].sortOrder, 'A blank sort order stays blank');
  }

  @isTest
  static void noActiveExampleGivesAnEmptyList() {
    CoverLetterSampleController.samplesOverride = new List<Cover_Letter_Sample__mdt>();

    Assert.isTrue(
      CoverLetterSampleController.getSamples().isEmpty(),
      'An empty list, not an error'
    );
  }

  @isTest
  static void theSiteGuestReadsTheSameExamples() {
    User guest = SiteGuestTestSupport.preparedGuest();
    List<CoverLetterSampleController.Sample> samples;
    Test.startTest();
    System.runAs(guest) {
      samples = CoverLetterSampleController.getSamples();
    }
    Test.stopTest();

    Assert.areEqual(4, samples.size(), 'The guest reads all four examples');
    Assert.isTrue(
      samples[0].posting.length() > 255,
      'The guest reads the whole posting'
    );
  }
}
