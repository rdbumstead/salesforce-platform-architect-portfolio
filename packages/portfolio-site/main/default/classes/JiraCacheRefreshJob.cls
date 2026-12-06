/**
 * @description       : Refreshes the Jira roadmap cache. Reads the project
 *                      key from Portfolio_Config__mdt (SPAP when the field is blank), runs the
 *                      roadmap search through JiraService, and inserts one Jira_Cache__c row
 *                      holding the schemaVersion 1 payload built from DeliveryController's
 *                      DTOs. The payload says how many issues were read and whether Jira had
 *                      more. When the issues would pass the field's length, the newest that
 *                      fit are kept and the rest dropped, so the insert never fails for size.
 *                      A failed call inserts nothing, so the newest good row keeps
 *                      serving, and counts as a failure on the jira circuit breaker. Three
 *                      failures in a row open it, and refreshes skip Jira for 30 minutes (SAS
 *                      8.4). With no config record it logs and exits. Queueable because
 *                      scheduled Apex cannot call out synchronously.
 *                      IntegrationCacheRefreshScheduler enqueues it every 15 minutes.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/21/2026
 * @Test Class        : [JiraCacheRefreshJobTest]
 **/
public with sharing class JiraCacheRefreshJob implements Queueable, Database.AllowsCallouts {
  /**
   * @description Queueable entry point. Runs refresh().
   * @param context Queueable context.
   */
  public void execute(QueueableContext context) {
    refresh();
  }

  /**
   * @description One refresh: config, breaker check, callout, then the writes. Every write
   *              happens after the callout.
   * @return String One of the GitHubCacheRefreshJob.OUTCOME_ constants.
   */
  public static String refresh() {
    Portfolio_Config__mdt config = config();
    if (config == null) {
      PortfolioLog.info(
        'JiraCacheRefreshJob: no Portfolio_Config__mdt record, nothing refreshed.'
      );
      return GitHubCacheRefreshJob.OUTCOME_NO_CONFIG;
    }
    if (CircuitBreaker.isOpen(CircuitBreaker.KEY_JIRA)) {
      return GitHubCacheRefreshJob.OUTCOME_OPEN_CIRCUIT;
    }

    JiraService.RoadmapRead read;
    try {
      read = JiraService.readRoadmap(JiraService.projectKey(config));
    } catch (Exception e) {
      // Recovered on purpose: the newest good row keeps serving and the breaker counts it.
      PortfolioLog.info('JiraCacheRefreshJob failed: ' + e.getTypeName());
      CircuitBreaker.recordFailure(CircuitBreaker.KEY_JIRA);
      return GitHubCacheRefreshJob.OUTCOME_FAILED;
    }

    DeliveryController.RoadmapPayload payload = new DeliveryController.RoadmapPayload();
    payload.schemaVersion = DeliveryController.SCHEMA_VERSION;
    payload.items = read.items;
    payload.itemsRead = read.items.size();
    payload.moreAvailable = read.moreAvailable == true;
    insert as system new Jira_Cache__c(
      JSON_Payload__c = serializeToFit(payload, payloadLimit())
    );
    CircuitBreaker.recordSuccess(CircuitBreaker.KEY_JIRA);
    return GitHubCacheRefreshJob.OUTCOME_REFRESHED;
  }

  /**
   * Characters kept free below the field length. The fit measures the exact JSON that is
   * stored, so this only has to absorb a difference in how the platform counts a character.
   * It costs about four issues at the size the roadmap holds today.
   */
  @TestVisible
  private static final Integer PAYLOAD_MARGIN = 1000;

  /**
   * @description The longest payload the refresh stores: the declared length of
   *              Jira_Cache__c.JSON_Payload__c, read from the describe, less PAYLOAD_MARGIN.
   * @return Integer The limit in characters.
   */
  @TestVisible
  private static Integer payloadLimit() {
    return Jira_Cache__c.JSON_Payload__c.getDescribe().getLength() -
      PAYLOAD_MARGIN;
  }

  /**
   * @description Serializes the payload, keeping the newest issues that fit in maxLength and
   *              dropping the rest. The items arrive newest first, so the cut drops from the
   *              end. itemsRead is left as set, so the stored row still says how many were read.
   * @param payload The payload, items newest first.
   * @param maxLength The longest JSON allowed.
   * @return String The JSON, at most maxLength characters.
   */
  @TestVisible
  private static String serializeToFit(
    DeliveryController.RoadmapPayload payload,
    Integer maxLength
  ) {
    String serialized = JSON.serialize(payload);
    if (serialized.length() <= maxLength) {
      return serialized;
    }
    List<DeliveryController.RoadmapItem> all = payload.items;
    payload.items = new List<DeliveryController.RoadmapItem>();
    // The payload with no items, then each item and the comma before it while they fit.
    Integer size = JSON.serialize(payload).length();
    for (DeliveryController.RoadmapItem item : all) {
      Integer itemSize =
        JSON.serialize(item).length() + (payload.items.isEmpty() ? 0 : 1);
      if (size + itemSize > maxLength) {
        break;
      }
      payload.items.add(item);
      size += itemSize;
    }
    serialized = JSON.serialize(payload);
    // A guard in case the sum and the whole ever disagree. It drops until the JSON fits.
    while (serialized.length() > maxLength && !payload.items.isEmpty()) {
      payload.items.remove(payload.items.size() - 1);
      serialized = JSON.serialize(payload);
    }
    return serialized;
  }

  // Tests set these to stand in for the org's record, or for its absence.
  @TestVisible
  private static Boolean configOverridden = false;
  @TestVisible
  private static Portfolio_Config__mdt configOverride;

  private static Portfolio_Config__mdt config() {
    return configOverridden ? configOverride : PortfolioService.getConfig();
  }
}
