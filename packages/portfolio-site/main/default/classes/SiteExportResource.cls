/**
 * @description       : The static site's build time read (/site/export). GET with no call lists
 *                      the allowlist. GET ?call=Class.method&params=<JSON> runs one allowlisted
 *                      site controller method and returns its result as the component would
 *                      receive it, with null fields left out. Only a user holding the
 *                      Site_Build_Export custom permission may call it, and the site guest never
 *                      does. GET ?calls=<JSON list> runs many calls in one request. It answers
 *                      them in order and stops early when the request has used a set share of
 *                      its limits, so the caller asks again for the rest. Performs no DML.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 11/02/2026
 * @Test Class        : [SiteExportResourceTest, SiteExportListTest]
 **/
@RestResource(urlMapping='/site/export/*')
global with sharing class SiteExportResource {
  /** The custom permission that lets a user read the export. */
  public static final String PERMISSION = 'Site_Build_Export';

  /**
   * A list stops before its next call once the request has passed any of these. Each leaves room
   * for one more call inside the synchronous limits of 100 queries, 10 seconds and 6 MB of heap.
   * The text is held more than once while the response is built.
   */
  @TestVisible
  private static Integer maxQueries = 70;
  private static final Integer MAX_CPU_MS = 5000;
  private static final Integer MAX_CHARS = 1000000;

  @TestVisible
  private static Boolean throwException = false;

  /**
   * @description Lists the allowlist, or runs one allowlisted call or a list of them.
   * @example
   * GET /services/apexrest/site/export?call=ResumeController.getHeader
   */
  @HttpGet
  global static void doGet() {
    RestRequest req = RestContext.request;
    RestResponse res = RestContext.response;
    res.addHeader('Content-Type', 'application/json');
    res.addHeader('Cache-Control', 'no-store');
    if (!FeatureManagement.checkPermission(PERMISSION)) {
      respond(
        res,
        403,
        error('FORBIDDEN', 'The export needs the Site_Build_Export permission.')
      );
      return;
    }
    String calls = req.params.get('calls');
    if (String.isNotBlank(calls)) {
      respondToList(res, calls);
      return;
    }
    String call = req.params.get('call');
    if (String.isBlank(call)) {
      respond(
        res,
        200,
        JSON.serialize(
          new Map<String, Object>{ 'calls' => SiteExportCalls.describe() }
        )
      );
      return;
    }
    try {
      respond(res, 200, resultOf(call, parseParams(req.params.get('params'))));
    } catch (SiteExportCalls.NotAllowedException e) {
      respond(res, 400, error('NOT_ALLOWED', e.getMessage()));
    } catch (JSONException e) {
      respond(res, 400, error('NOT_ALLOWED', 'params must be a JSON object.'));
    } catch (Exception e) {
      respond(res, 500, error('CALL_FAILED', failureOf(e)));
    }
  }

  /**
   * Answers {"results":[...]}, one entry for each call that ran, in the order asked. An entry
   * holds the call's result or its own error. The first call always runs, so a caller that asks
   * again for the rest always moves forward.
   */
  private static void respondToList(RestResponse res, String raw) {
    List<Map<String, Object>> asked;
    try {
      asked = parseCalls(raw);
    } catch (SiteExportCalls.NotAllowedException e) {
      respond(res, 400, error('NOT_ALLOWED', e.getMessage()));
      return;
    } catch (JSONException e) {
      respond(res, 400, error('NOT_ALLOWED', 'calls must be a JSON list.'));
      return;
    }
    List<String> entries = new List<String>();
    Integer size = 0;
    for (Map<String, Object> item : asked) {
      if (!entries.isEmpty() && isNearLimit(size)) {
        break;
      }
      String entry = entryFor(item);
      size += entry.length();
      entries.add(entry);
    }
    respond(res, 200, '{"results":[' + String.join(entries, ',') + ']}');
  }

  private static Boolean isNearLimit(Integer size) {
    return Limits.getQueries() >= maxQueries ||
      Limits.getCpuTime() >= MAX_CPU_MS ||
      size >= MAX_CHARS;
  }

  private static String entryFor(Map<String, Object> item) {
    String call = String.valueOf(item.get('call'));
    try {
      return resultOf(call, paramsOf(item.get('params')));
    } catch (SiteExportCalls.NotAllowedException e) {
      return error(call, 'NOT_ALLOWED', e.getMessage());
    } catch (Exception e) {
      return error(call, 'CALL_FAILED', failureOf(e));
    }
  }

  private static String resultOf(String call, Map<String, Object> params) {
    if (Test.isRunningTest() && throwException) {
      throw new CalloutException('Forced Exception');
    }
    return '{"call":' +
      JSON.serialize(call) +
      ',"result":' +
      serialize(SiteExportCalls.run(call, params)) +
      '}';
  }

  /**
   * @description The result as JSON with null fields left out, the way a component receives it.
   * @param result a controller method's result
   * @return the JSON text
   */
  public static String serialize(Object result) {
    return JSON.serialize(result, true);
  }

  private static List<Map<String, Object>> parseCalls(String raw) {
    Object parsed = JSON.deserializeUntyped(raw);
    if (
      !(parsed instanceof List<Object>) || ((List<Object>) parsed).isEmpty()
    ) {
      throw new SiteExportCalls.NotAllowedException(
        'calls must be a list with at least one call.'
      );
    }
    List<Map<String, Object>> asked = new List<Map<String, Object>>();
    for (Object item : (List<Object>) parsed) {
      if (!(item instanceof Map<String, Object>)) {
        throw new SiteExportCalls.NotAllowedException(
          'Each call must be a JSON object.'
        );
      }
      asked.add((Map<String, Object>) item);
    }
    return asked;
  }

  private static Map<String, Object> parseParams(String raw) {
    return paramsOf(String.isBlank(raw) ? null : JSON.deserializeUntyped(raw));
  }

  private static Map<String, Object> paramsOf(Object parsed) {
    if (parsed == null) {
      return new Map<String, Object>();
    }
    if (!(parsed instanceof Map<String, Object>)) {
      throw new SiteExportCalls.NotAllowedException(
        'params must be a JSON object.'
      );
    }
    return (Map<String, Object>) parsed;
  }

  private static String failureOf(Exception e) {
    return 'The call failed: ' + e.getTypeName();
  }

  private static String error(String code, String message) {
    return JSON.serialize(
      new Map<String, String>{ 'error' => code, 'message' => message }
    );
  }

  private static String error(String call, String code, String message) {
    return JSON.serialize(
      new Map<String, String>{
        'call' => call,
        'error' => code,
        'message' => message
      }
    );
  }

  private static void respond(RestResponse res, Integer status, String body) {
    res.statusCode = status;
    res.responseBody = Blob.valueOf(body);
  }
}
