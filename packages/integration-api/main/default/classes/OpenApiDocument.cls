/**
 * @description       : Serves the machine readable API specs at
 *                      /services/apexrest/openapi.json. ?spec=papi (the default) returns the
 *                      Experience API, ?spec=sapi the System API. Only version 2 is served, as
 *                      ?version=v2 or with no version. ?version=v1 answers 410, because the v1
 *                      document is retired. The body is the PAPI_OpenAPI_V2 or SAPI_OpenAPI_V2
 *                      static resource, which scripts/sync-specs.js generates from
 *                      packages/integration-api/specs, so it always matches the API reference.
 *                      Open to the site guest, read only, no DML and no callout.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/23/2026
 * @Test Class        : [OpenApiDocumentTest]
 **/
// Salesforce reads a .json suffix as the response format, so /openapi.json and /openapi
// both reach this mapping.
@RestResource(urlMapping='/openapi')
global with sharing class OpenApiDocument {
  public static final String DEFAULT_SPEC = 'papi';
  public static final String DEFAULT_VERSION = 'v2';
  public static final String CACHE_CONTROL = 'public, max-age=3600';
  public static final String PAGES_BASE = 'https://rdbumstead.github.io/salesforce-platform-architect-portfolio/api/oas/';

  /** Query value to static resource name. */
  public static final Map<String, String> RESOURCE_BY_SPEC = new Map<String, String>{
    'papi' => 'PAPI_OpenAPI_V2',
    'sapi' => 'SAPI_OpenAPI_V2'
  };

  /**
   * @description GET /openapi.json?spec=papi|sapi&version=v2. 200 with the OpenAPI
   *              document, 400 for an unknown spec or version, 410 for the retired v1
   *              document, 503 when the resource is missing. The version defaults to v2.
   */
  @HttpGet
  global static void getDocument() {
    RestRequest request = RestContext.request;
    RestResponse response = RestContext.response;
    String spec = request?.params?.get('spec');
    spec = String.isBlank(spec) ? DEFAULT_SPEC : spec.trim().toLowerCase();
    String version = request?.params?.get('version');
    version = String.isBlank(version)
      ? DEFAULT_VERSION
      : version.trim().toLowerCase();
    response.addHeader('Content-Type', 'application/json');

    if (!RESOURCE_BY_SPEC.containsKey(spec)) {
      writeError(
        response,
        400,
        'BAD_REQUEST',
        'Unknown spec. Use spec=papi or spec=sapi.'
      );
      return;
    }
    if (version == 'v1') {
      writeError(
        response,
        410,
        'GONE',
        'The v1 document has been retired. Use version=v2.'
      );
      return;
    }
    if (version != 'v2') {
      writeError(
        response,
        400,
        'BAD_REQUEST',
        'Unknown version. Use version=v2.'
      );
      return;
    }
    Blob body = resourceBody(RESOURCE_BY_SPEC.get(spec));
    if (body == null) {
      writeError(
        response,
        503,
        'SERVICE_UNAVAILABLE',
        ApiMessages.openApiMissing(pagesUrl(spec))
      );
      return;
    }
    response.statusCode = 200;
    response.addHeader('Cache-Control', CACHE_CONTROL);
    response.responseBody = body;
  }

  // The same description on GitHub Pages, for example
  // https://rdbumstead.github.io/salesforce-platform-architect-portfolio/api/oas/portfolio-papi-v2.
  @TestVisible
  private static String pagesUrl(String spec) {
    return PAGES_BASE +
      ('papi'.equals(spec) ? 'portfolio-papi-v2' : 'salesforce-sapi-v2');
  }

  private static Blob resourceBody(String name) {
    List<StaticResource> rows = [
      SELECT Body
      FROM StaticResource
      WHERE Name = :name
      WITH SYSTEM_MODE
      LIMIT 1
    ];
    return rows.isEmpty() ? null : rows[0].Body;
  }

  /** Same fields as the specs' Error schema. */
  private static void writeError(
    RestResponse response,
    Integer status,
    String errorCode,
    String message
  ) {
    response.statusCode = status;
    response.addHeader('Cache-Control', 'no-store');
    if (status == 503) {
      response.addHeader(
        'Retry-After',
        String.valueOf(ApiRequestContext.DEFAULT_RETRY_AFTER_SECONDS)
      );
    }
    response.responseBody = Blob.valueOf(
      JSON.serialize(
        new Map<String, Object>{
          'httpStatus' => status,
          'errorCode' => errorCode,
          'message' => message,
          'correlationId' => UUID.randomUUID().toString(),
          'retryable' => status == 503,
          'help' => ApiMessages.helpUrl(errorCode, 'papi')
        }
      )
    );
  }
}
