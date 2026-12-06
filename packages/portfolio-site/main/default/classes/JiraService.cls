/**
 * @description       : Reads the public roadmap from Jira through the Jira_API Named Credential
 *                      and maps it to DeliveryController.RoadmapItem, the payload DTO of the
 *                      Delivery page. The search is
 *                      POST /rest/api/3/search/jql with my roadmap JQL: only
 *                      issues labelled portfolio-roadmap in the configured project, SPAP by
 *                      default. Only JiraCacheRefreshJob calls it, as the scheduling admin.
 *                      A failure throws JiraServiceException so the job inserts nothing and
 *                      counts the failure on the circuit breaker.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/12/2025
 * @Test Class        : [JiraServiceTest]
 **/
public with sharing class JiraService {
  /**
   * @description Thrown when the roadmap cannot be read: a bad project key, a non-200 status
   *              or a body without an issue list.
   */
  public class JiraServiceException extends Exception {
  }

  public static final String DEFAULT_PROJECT_KEY = 'SPAP';
  public static final String ROADMAP_LABEL = 'portfolio-roadmap';
  /** The most issues one read keeps. */
  public static final Integer MAX_RESULTS = 300;
  /** The most issues one request asks for. Jira may send fewer and a token for the rest. */
  public static final Integer PAGE_SIZE = 100;
  /**
   * A safety stop on pages, so a token that never ends cannot loop the callouts. Ten pages
   * reach MAX_RESULTS as long as Jira sends at least 30 issues a page, under its documented
   * default page of 50.
   */
  public static final Integer MAX_PAGES = 10;

  /**
   * @description One roadmap read: the issues kept, newest updated first, and whether Jira
   *              held more than the read took.
   */
  public class RoadmapRead {
    public List<DeliveryController.RoadmapItem> items;
    public Boolean moreAvailable;
  }
  public static final List<String> FIELDS = new List<String>{
    'summary',
    'status',
    'issuetype',
    'parent',
    'updated'
  };

  /** A Jira project key: a capital letter, then capitals, digits or underscores. */
  private static final Pattern PROJECT_KEY = Pattern.compile(
    '^[A-Z][A-Z0-9_]{0,9}$'
  );

  /**
   * @description The project to read: Jira_Project_Key__c of the config record, or SPAP when
   *              the field is blank.
   * @param config The Portfolio_Config__mdt record, may be null.
   * @return String The project key, trimmed.
   */
  public static String projectKey(Portfolio_Config__mdt config) {
    String configured = config?.Jira_Project_Key__c;
    return String.isBlank(configured) ? DEFAULT_PROJECT_KEY : configured.trim();
  }

  /**
   * @description The roadmap JQL for a project. The label is quoted because it holds
   *              a hyphen.
   * @param projectKey A valid Jira project key.
   * @return String The JQL.
   */
  public static String roadmapJql(String projectKey) {
    return 'project = ' +
      projectKey +
      ' AND labels = "' +
      ROADMAP_LABEL +
      '" ORDER BY updated DESC';
  }

  /**
   * @description Runs the roadmap search and maps the issues.
   * @param projectKey A Jira project key, for example SPAP.
   * @return List<DeliveryController.RoadmapItem> At most MAX_RESULTS issues.
   * @throws JiraServiceException As readRoadmap.
   */
  public static List<DeliveryController.RoadmapItem> fetchRoadmap(
    String projectKey
  ) {
    return readRoadmap(projectKey).items;
  }

  /**
   * @description Runs the roadmap search and maps the issues, newest updated first as the
   *              JQL orders them. Each request asks for PAGE_SIZE or what is left, whichever
   *              is smaller. Atlassian documents a page of up to 5000 issues but may return
   *              fewer when fields are requested, so the search follows nextPageToken until
   *              MAX_RESULTS issues are read, the last page arrives or MAX_PAGES is hit.
   * @param projectKey A Jira project key, for example SPAP.
   * @return RoadmapRead At most MAX_RESULTS issues. moreAvailable is true when Jira sent a
   *                     token for another page or more issues than the read kept.
   * @throws JiraServiceException When the key is invalid, the status is not 200 or the body
   *                              holds no issue list.
   */
  public static RoadmapRead readRoadmap(String projectKey) {
    if (
      String.isBlank(projectKey) || !PROJECT_KEY.matcher(projectKey).matches()
    ) {
      throw new JiraServiceException('Invalid Jira project key.');
    }
    List<DeliveryController.RoadmapItem> items = new List<DeliveryController.RoadmapItem>();
    String pageToken = null;
    Integer pages = 0;
    do {
      Integer wanted = Math.min(PAGE_SIZE, MAX_RESULTS - items.size());
      HttpResponse response = new Http()
        .send(searchRequest(projectKey, wanted, pageToken));
      if (response.getStatusCode() != 200) {
        throw new JiraServiceException('HTTP ' + response.getStatusCode());
      }
      items.addAll(parseIssues(response.getBody()));
      pageToken = nextPageToken(response.getBody());
      pages++;
    } while (
      pageToken != null &&
      items.size() < MAX_RESULTS &&
      pages < MAX_PAGES
    );
    RoadmapRead read = new RoadmapRead();
    read.moreAvailable = pageToken != null || items.size() > MAX_RESULTS;
    while (items.size() > MAX_RESULTS) {
      items.remove(items.size() - 1);
    }
    read.items = items;
    return read;
  }

  private static HttpRequest searchRequest(
    String projectKey,
    Integer maxResults,
    String pageToken
  ) {
    Map<String, Object> body = new Map<String, Object>{
      'jql' => roadmapJql(projectKey),
      'fields' => FIELDS,
      'maxResults' => maxResults
    };
    if (pageToken != null) {
      body.put('nextPageToken', pageToken);
    }
    HttpRequest request = new HttpRequest();
    request.setEndpoint('callout:Jira_API/rest/api/3/search/jql');
    request.setMethod('POST');
    request.setHeader('Content-Type', 'application/json');
    request.setHeader('Accept', 'application/json');
    request.setBody(JSON.serialize(body));
    return request;
  }

  /** The token for the next page, or null on the last page (Atlassian omits it there). */
  private static String nextPageToken(String body) {
    Object parsed = JSON.deserializeUntyped(body);
    String token = stringOf(
      ((Map<String, Object>) parsed).get('nextPageToken')
    );
    return String.isBlank(token) ? null : token;
  }

  @TestVisible
  private static List<DeliveryController.RoadmapItem> parseIssues(String body) {
    Object parsed;
    try {
      parsed = JSON.deserializeUntyped(body);
    } catch (JSONException e) {
      throw new JiraServiceException('Body is not JSON.', e);
    }
    Object issues = parsed instanceof Map<String, Object>
      ? ((Map<String, Object>) parsed).get('issues')
      : null;
    if (!(issues instanceof List<Object>)) {
      throw new JiraServiceException('Body has no issue list.');
    }
    List<DeliveryController.RoadmapItem> items = new List<DeliveryController.RoadmapItem>();
    for (Object entry : (List<Object>) issues) {
      if (entry instanceof Map<String, Object>) {
        items.add(toItem((Map<String, Object>) entry));
      }
    }
    return items;
  }

  private static DeliveryController.RoadmapItem toItem(
    Map<String, Object> issue
  ) {
    Map<String, Object> fields = mapOf(issue.get('fields'));
    Map<String, Object> status = mapOf(fields?.get('status'));
    Map<String, Object> category = mapOf(status?.get('statusCategory'));

    DeliveryController.RoadmapItem item = new DeliveryController.RoadmapItem();
    item.key = stringOf(issue.get('key'));
    item.summary = stringOf(fields?.get('summary'));
    item.status = stringOf(status?.get('name'));
    item.statusCategory = stringOf(category?.get('key'));
    item.type = stringOf(mapOf(fields?.get('issuetype'))?.get('name'));
    Map<String, Object> parent = mapOf(fields?.get('parent'));
    item.epicKey = stringOf(parent?.get('key'));
    item.epicName = stringOf(mapOf(parent?.get('fields'))?.get('summary'));
    item.updatedAt = DeliveryController.parseTimestamp(
      stringOf(fields?.get('updated'))
    );
    return item;
  }

  private static Map<String, Object> mapOf(Object value) {
    return value instanceof Map<String, Object>
      ? (Map<String, Object>) value
      : null;
  }

  private static String stringOf(Object value) {
    return value instanceof String ? (String) value : null;
  }
}
