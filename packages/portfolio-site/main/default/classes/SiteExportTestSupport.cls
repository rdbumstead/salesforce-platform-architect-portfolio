/**
 * @description       : Shared setup for the site export tests. Creates a build user the way
 *                      production's is set up (the Portfolio API Integration profile with
 *                      Portfolio_Guest and Portfolio_Site_Build), calls the export as that user,
 *                      and compares each result with what the real site guest reads. It also
 *                      creates the pull request preview reader, which holds Portfolio_Site_Build
 *                      and Portfolio_Preview_Read and never Portfolio_Guest.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 11/02/2026
 * @Test Class        : [SiteExportResourceTest, SiteExportListTest]
 **/
@isTest
public with sharing class SiteExportTestSupport {
  public static final String BUILD_PROFILE = 'Portfolio API Integration';
  public static final String BUILD_USERNAME_PREFIX = 'site-build-test.';
  public static final String BUILD_PERMISSION_SET = 'Portfolio_Site_Build';
  public static final String PREVIEW_PERMISSION_SET = 'Portfolio_Preview_Read';
  public static final String PREVIEW_ALIAS = 'pvread';

  /**
   * Keys that measure the call itself, not any record: when it ran and how long the describe
   * took. They differ between any two calls, so the comparison masks them and nothing else.
   */
  private static final List<Pattern> VOLATILE = new List<Pattern>{
    Pattern.compile('"generatedAt":"[^"]*"'),
    Pattern.compile('"cpuMs":[0-9]+')
  };

  /**
   * @description Creates the build user in its own runAs block, so tests can mix it with data.
   * @return the new user
   */
  public static User createBuildUser() {
    return createUser(
      new List<String>{ 'Portfolio_Guest', 'Portfolio_Site_Build' },
      'sitebld'
    );
  }

  /**
   * @description Creates a user like the build user without the build permission set, so a
   *              test can prove the export refuses it whoever runs the tests.
   * @return the new user
   */
  public static User createUserWithoutBuildPermission() {
    return createUser(new List<String>{ 'Portfolio_Guest' }, 'nobuild');
  }

  /**
   * @description Creates the pull request preview reader the way production's will be set up:
   *              the same profile as the build user, with Portfolio_Site_Build to open the
   *              export and Portfolio_Preview_Read for the guest's reads, and nothing else.
   * @return the new user
   */
  public static User createPreviewUser() {
    return createUser(
      new List<String>{ BUILD_PERMISSION_SET, PREVIEW_PERMISSION_SET },
      PREVIEW_ALIAS
    );
  }

  /**
   * @description The preview reader that a test setup method created.
   * @return the user
   */
  public static User previewUser() {
    return [
      SELECT Id
      FROM User
      WHERE
        Username LIKE :BUILD_USERNAME_PREFIX + '%'
        AND Alias = :PREVIEW_ALIAS
      LIMIT 1
    ];
  }

  /**
   * @description One fetched docs row, so the docs list has a document to name.
   * @return the row, not yet inserted
   */
  public static Source_Cache__c docsCacheRow() {
    for (Source_File__mdt file : Source_File__mdt.getAll().values()) {
      if (file.Source_Key__c == 'docs') {
        return new Source_Cache__c(
          Path__c = file.Path__c,
          Content__c = '# A document\n\nBody text.',
          Html_Url__c = 'https://github.com/o/r/blob/main/' + file.Path__c,
          Fetched_At__c = Datetime.now(),
          Checked_At__c = Datetime.now(),
          Last_Status__c = '200'
        );
      }
    }
    Assert.fail('A docs source file record is deployed');
    return null;
  }

  private static User createUser(List<String> permissionSets, String alias) {
    User build;
    System.runAs(new User(Id = UserInfo.getUserId())) {
      Profile integrationProfile = [
        SELECT Id
        FROM Profile
        WHERE Name = :BUILD_PROFILE
        LIMIT 1
      ];
      build = new User(
        Username = BUILD_USERNAME_PREFIX +
          Crypto.getRandomInteger() +
          '@example.com.portfolio',
        Email = 'site-build-test@example.com',
        LastName = 'Site Build',
        Alias = alias,
        ProfileId = integrationProfile.Id,
        TimeZoneSidKey = 'America/Edmonton',
        LocaleSidKey = 'en_US',
        EmailEncodingKey = 'UTF-8',
        LanguageLocaleKey = 'en_US'
      );
      insert build;
      List<PermissionSetAssignment> assignments = new List<PermissionSetAssignment>();
      for (PermissionSet permissionSet : [
        SELECT Id
        FROM PermissionSet
        WHERE Name IN :permissionSets
      ]) {
        assignments.add(
          new PermissionSetAssignment(
            AssigneeId = build.Id,
            PermissionSetId = permissionSet.Id
          )
        );
      }
      Assert.areEqual(
        permissionSets.size(),
        assignments.size(),
        'Every permission set the user needs is deployed: ' + permissionSets
      );
      insert assignments;
    }
    return build;
  }

  /**
   * @description Calls the export the way the build does.
   * @param call the call name, or null for the allowlist
   * @param params the JSON params text, or null
   * @return the response
   */
  public static RestResponse get(String call, String params) {
    return send(new Map<String, String>{ 'call' => call, 'params' => params });
  }

  /**
   * @description Calls the export with a list of calls, the way the build does.
   * @param calls the JSON list text
   * @return the response
   */
  public static RestResponse getList(String calls) {
    return send(new Map<String, String>{ 'calls' => calls });
  }

  private static RestResponse send(Map<String, String> query) {
    RestRequest req = new RestRequest();
    req.requestURI = '/services/apexrest/site/export';
    req.httpMethod = 'GET';
    for (String name : query.keySet()) {
      if (query.get(name) != null) {
        req.params.put(name, query.get(name));
      }
    }
    RestContext.request = req;
    RestContext.response = new RestResponse();
    SiteExportResource.doGet();
    return RestContext.response;
  }

  /**
   * @description The result text from an export body, exactly as the endpoint wrote it.
   * @param call the call name
   * @param res the response
   * @return the result JSON text
   */
  public static String resultText(String call, RestResponse res) {
    String body = res.responseBody.toString();
    String prefix = '{"call":' + JSON.serialize(call) + ',"result":';
    Assert.areEqual(
      200,
      res.statusCode,
      call + ' should answer 200, got ' + body
    );
    Assert.isTrue(
      body.startsWith(prefix),
      call + ' body should open with the call'
    );
    return body.substring(prefix.length(), body.length() - 1);
  }

  /**
   * @description Masks the keys that measure the call itself.
   * @param json the JSON text
   * @return the text with those values blanked
   */
  public static String masked(String json) {
    String result = json;
    for (Pattern volatileKey : VOLATILE) {
      result = volatileKey.matcher(result).replaceAll('"masked":0');
    }
    return result;
  }

  /**
   * @description Asserts the export, read as the build user, returns what the guest reads.
   * @param build the build user
   * @param call the call name
   * @param params the parameters
   */
  public static void assertSameAsGuest(
    User build,
    String call,
    Map<String, Object> params
  ) {
    User guest = SiteGuestTestSupport.preparedGuest();
    String guestJson;
    System.runAs(guest) {
      guestJson = SiteExportResource.serialize(
        SiteExportCalls.run(call, params)
      );
    }
    String exported;
    System.runAs(build) {
      exported = resultText(call, get(call, JSON.serialize(params)));
    }
    String guestMasked = masked(guestJson);
    String exportedMasked = masked(exported);
    Assert.isTrue(
      guestMasked == exportedMasked,
      call +
        ' ' +
        JSON.serialize(params) +
        ' differs from what the guest reads. ' +
        firstDifference(guestMasked, exportedMasked)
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

  /**
   * @description Says where two texts first differ, with the text around that place from each.
   *              A whole result is too long for a failure message, which the platform cuts short.
   * @param expected what the guest read
   * @param actual what the export returned
   * @return one line naming the position and showing both sides of it
   */
  public static String firstDifference(String expected, String actual) {
    Integer shorter = Math.min(expected.length(), actual.length());
    Integer at = 0;
    while (at < shorter && expected.charAt(at) == actual.charAt(at)) {
      at++;
    }
    Integer fromIndex = Math.max(0, at - 160);
    return 'First difference at character ' +
      at +
      ' of ' +
      expected.length() +
      ' and ' +
      actual.length() +
      '. Guest: ' +
      expected.substring(fromIndex, Math.min(expected.length(), at + 120)) +
      ' Export: ' +
      actual.substring(fromIndex, Math.min(actual.length(), at + 120));
  }
}
