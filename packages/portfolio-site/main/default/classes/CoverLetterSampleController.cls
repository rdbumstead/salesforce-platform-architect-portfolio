/**
 * @description       : Serves the example job postings a visitor can pick in the cover letter
 *                      generator. getSamples() returns the active Cover_Letter_Sample__mdt
 *                      records in sort order, each with the button text, the company, the job
 *                      title and the posting. SOQL reads the type because getAll() returns only
 *                      the first 255 characters of a long text field. The postings are invented
 *                      and hold no personal data. The static site reads this through the export
 *                      allowlist (SiteExportCalls), so the guest and the build user get the
 *                      same list.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/04/2026
 * @Test Class        : [CoverLetterSampleControllerTest]
 **/
public with sharing class CoverLetterSampleController {
  @TestVisible
  private static List<Cover_Letter_Sample__mdt> samplesOverride;

  /**
   * @description One example posting, ready to fill the three fields.
   */
  public class Sample {
    @AuraEnabled
    public String id;
    @AuraEnabled
    public String label;
    @AuraEnabled
    public String company;
    @AuraEnabled
    public String jobTitle;
    @AuraEnabled
    public String posting;
    @AuraEnabled
    public Integer sortOrder;
  }

  /**
   * @description Returns the active examples in sort order, then by name. A record with no sort
   *              order comes last.
   * @return List<Sample> The examples, or an empty list when none is active.
   * @example
   * List<CoverLetterSampleController.Sample> samples = CoverLetterSampleController.getSamples();
   */
  @AuraEnabled(cacheable=true)
  public static List<Sample> getSamples() {
    // System mode, because the examples are public by design and no reader holds a grant on the type.
    List<Cover_Letter_Sample__mdt> records = samplesOverride != null
      ? samplesOverride
      : [
          SELECT
            DeveloperName,
            MasterLabel,
            Company__c,
            Job_Title__c,
            Posting__c,
            Sort_Order__c,
            Is_Active__c
          FROM Cover_Letter_Sample__mdt
          WHERE Is_Active__c = TRUE
          WITH SYSTEM_MODE
          ORDER BY Sort_Order__c ASC NULLS LAST, DeveloperName ASC
        ];
    List<Sample> samples = new List<Sample>();
    for (Cover_Letter_Sample__mdt record : records) {
      if (record.Is_Active__c != true) {
        continue;
      }
      Sample sample = new Sample();
      sample.id = record.DeveloperName;
      sample.label = record.MasterLabel;
      sample.company = record.Company__c;
      sample.jobTitle = record.Job_Title__c;
      sample.posting = record.Posting__c;
      sample.sortOrder = record.Sort_Order__c == null
        ? null
        : record.Sort_Order__c.intValue();
      samples.add(sample);
    }
    return samples;
  }
}
