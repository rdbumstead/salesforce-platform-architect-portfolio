/**
 * @description       : Tests for OpenApiDocument: the default and named specs come back
 *                      as the generated OpenAPI JSON with a public cache header, an unknown spec
 *                      is a 400 in the specs' Error shape, and the site guest can read it.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/23/2026
 **/
@IsTest
private class OpenApiDocumentTest {
  private static RestResponse call(String spec) {
    return call(spec, null);
  }

  private static RestResponse call(String spec, String version) {
    RestRequest request = new RestRequest();
    request.requestURI = '/services/apexrest/openapi.json';
    request.httpMethod = 'GET';
    if (spec != null) {
      request.addParameter('spec', spec);
    }
    if (version != null) {
      request.addParameter('version', version);
    }
    RestContext.request = request;
    RestContext.response = new RestResponse();
    OpenApiDocument.getDocument();
    return RestContext.response;
  }

  private static Map<String, Object> bodyOf(RestResponse response) {
    return (Map<String, Object>) JSON.deserializeUntyped(
      response.responseBody.toString()
    );
  }

  @IsTest
  static void shouldReturnPapiWhenNoSpecIsGiven() {
    Test.startTest();
    RestResponse response = call(null);
    Test.stopTest();

    Assert.areEqual(200, response.statusCode, 'OK');
    Map<String, Object> doc = bodyOf(response);
    Assert.isTrue(
      String.valueOf(doc.get('openapi')).startsWith('3.'),
      'An OpenAPI 3 document'
    );
    Map<String, Object> paths = (Map<String, Object>) doc.get('paths');
    Assert.isTrue(paths.containsKey('/resume/generate'), 'The PAPI paths');
    Assert.areEqual(
      OpenApiDocument.CACHE_CONTROL,
      response.headers.get('Cache-Control'),
      'Cacheable'
    );
    Assert.areEqual(
      'application/json',
      response.headers.get('Content-Type'),
      'JSON'
    );
  }

  @IsTest
  static void shouldReturnSapiWhenAsked() {
    Test.startTest();
    RestResponse response = call(' SAPI ');
    Test.stopTest();

    Assert.areEqual(200, response.statusCode, 'OK');
    Map<String, Object> paths = (Map<String, Object>) bodyOf(response)
      .get('paths');
    Assert.isTrue(paths.containsKey('/skills'), 'The SAPI paths');
  }

  @IsTest
  static void shouldServeV2WhenNoVersionIsGiven() {
    Test.startTest();
    RestResponse defaulted = call('sapi');
    RestResponse explicit = call('sapi', ' V2 ');
    Test.stopTest();

    Assert.areEqual(200, defaulted.statusCode, 'OK');
    Assert.areEqual(
      explicit.responseBody.toString(),
      defaulted.responseBody.toString(),
      'No version is v2'
    );
    Assert.isFalse(
      defaulted.responseBody.toString().contains('"accomplishments"'),
      'v2 holds no accomplishments'
    );
  }

  @IsTest
  static void shouldAnswer410WhenV1IsAsked() {
    Test.startTest();
    RestResponse sapi = call('sapi', 'v1');
    RestResponse papi = call('papi', ' V1 ');
    Test.stopTest();

    for (RestResponse v1 : new List<RestResponse>{ sapi, papi }) {
      Assert.areEqual(410, v1.statusCode, 'Gone');
      Map<String, Object> error = bodyOf(v1);
      Assert.areEqual('GONE', error.get('errorCode'), 'Error code');
      Assert.areEqual(410, error.get('httpStatus'), 'Status in the body');
      Assert.areEqual(false, error.get('retryable'), 'Not retryable');
      Assert.areEqual(
        'The v1 document has been retired. Use version=v2.',
        error.get('message'),
        'Points to v2'
      );
      Assert.areEqual(
        ApiMessages.helpUrl('GONE', 'papi'),
        error.get('help'),
        'Help link'
      );
      Assert.areEqual(
        'no-store',
        v1.headers.get('Cache-Control'),
        'Errors are not cached'
      );
      Assert.isFalse(
        v1.responseBody.toString().contains('"accomplishments"'),
        'No v1 document body'
      );
    }
  }

  @IsTest
  static void shouldReturn400WhenVersionIsUnknown() {
    Test.startTest();
    RestResponse response = call('papi', 'v3');
    Test.stopTest();

    Assert.areEqual(400, response.statusCode, 'Bad request');
    Map<String, Object> error = bodyOf(response);
    Assert.areEqual('BAD_REQUEST', error.get('errorCode'), 'Error code');
    Assert.areEqual(400, error.get('httpStatus'), 'Status in the body');
    Assert.areEqual(false, error.get('retryable'), 'Not retryable');
  }

  @IsTest
  static void shouldReturn503WhenV2ResourceIsMissing() {
    OpenApiDocument.RESOURCE_BY_SPEC.put('papi', 'No_Such_OpenAPI_V2');

    Test.startTest();
    RestResponse response = call('papi', 'v2');
    Test.stopTest();

    Assert.areEqual(503, response.statusCode, 'Unavailable');
    Assert.areEqual(
      ApiMessages.openApiMissing(OpenApiDocument.pagesUrl('papi')),
      bodyOf(response).get('message'),
      'Names the same description on GitHub'
    );
    Assert.areEqual(
      'https://rdbumstead.github.io/salesforce-platform-architect-portfolio/api/oas/portfolio-papi-v2',
      OpenApiDocument.pagesUrl('papi'),
      'PAPI v2 page'
    );
    Assert.areEqual(
      'https://rdbumstead.github.io/salesforce-platform-architect-portfolio/api/oas/salesforce-sapi-v2',
      OpenApiDocument.pagesUrl('sapi'),
      'SAPI v2 page'
    );
  }

  @IsTest
  static void shouldReturn400WhenSpecIsUnknown() {
    Test.startTest();
    RestResponse response = call('graphql');
    Test.stopTest();

    Assert.areEqual(400, response.statusCode, 'Bad request');
    Map<String, Object> error = bodyOf(response);
    Assert.areEqual('BAD_REQUEST', error.get('errorCode'), 'Error code');
    Assert.areEqual(400, error.get('httpStatus'), 'Status in the body');
    Assert.isNotNull(error.get('correlationId'), 'Correlation id');
    Assert.areEqual(false, error.get('retryable'), 'Not retryable');
    Assert.areEqual(
      'no-store',
      response.headers.get('Cache-Control'),
      'Errors are not cached'
    );
  }

  @IsTest
  static void shouldReturn503WhenResourceIsMissing() {
    OpenApiDocument.RESOURCE_BY_SPEC.put('gone', 'No_Such_OpenAPI_Resource');

    Test.startTest();
    RestResponse response = call('gone');
    Test.stopTest();

    Assert.areEqual(503, response.statusCode, 'Unavailable');
    Assert.areEqual(true, bodyOf(response).get('retryable'), 'Retryable');
    Assert.areEqual(
      String.valueOf(ApiRequestContext.DEFAULT_RETRY_AFTER_SECONDS),
      response.headers.get('Retry-After'),
      'A retryable 503 carries Retry-After'
    );
    Assert.areEqual(
      ApiMessages.helpUrl('SERVICE_UNAVAILABLE', 'papi'),
      bodyOf(response).get('help'),
      'Help link'
    );
  }

  @IsTest
  static void shouldServeTheGuest() {
    User guest = SiteGuestTestSupport.preparedGuest();

    RestResponse response;
    Test.startTest();
    System.runAs(guest) {
      response = call('papi');
    }
    Test.stopTest();

    Assert.areEqual(200, response.statusCode, 'The guest reads the spec');
  }
}
