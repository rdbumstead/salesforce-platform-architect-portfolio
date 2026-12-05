/**
 * @description       : Stores Governance_Event__e messages as Pipeline_Run__c rows.
 *                      Each event is upserted on Run_Key__c,
 *                      which is "<workflow>:<run id>", so a replayed event never adds a row and an
 *                      identical replay writes nothing. I keep the newest 60 rows of each
 *                      workflow. In the deploy workflow I keep governed rows apart: a deploy
 *                      row with a permit id is trimmed only past the newest 200 governed rows,
 *                      and a deploy row without one past the newest 60 of its own kind, so
 *                      everyday trimming never removes the evidence behind a governed deploy.
 *                      Events with an unknown workflow or status, or no run id, are skipped.
 *                      The known workflows are deploy, heartbeat, smoke (the live site check
 *                      that runs after a production deploy), site (the static site build) and
 *                      drill (a rehearsal that GlassOps denied on purpose). The known statuses
 *                      are Success, Failure and Denied.
 *                      Test counts and org coverage are stored only when they make sense together
 *                      (whole numbers, passed no more than run, coverage from 0 to 100), so the
 *                      Pillar E card never shows a broken number. The Jest counts follow the
 *                      same rule as a pair of their own, kept or dropped apart from the Apex ones.
 *                      A deploy event may carry the id of the GlassOps PERMIT it ran under. The
 *                      first time a successful deploy run is stored with a permit id, the
 *                      handler adds one to the running total of governed deploys in
 *                      Usage_Counter__c, which pruning never touches. A run already stored with a
 *                      permit id is never counted again, whatever its replays carry. A drill
 *                      run keeps the deny id in the same field when its status is Denied, and
 *                      is never counted as a governed deploy, whatever it carries.
 *                      The first time a deploy run is stored at all, whatever its status, the
 *                      handler also adds one to the running total of production deploys
 *                      recorded, so the Delivery page's count keeps rising after retention
 *                      trims the rows. A replay finds the stored row and is not counted
 *                      again. A replayed event for a run that retention has already trimmed is
 *                      stored and counted again, in both totals, as the governed total always
 *                      was. When that counter cannot be written the run is still stored and
 *                      the write failure is logged, because losing the run would cost more
 *                      than one missed count.
 *                      Each batch of events adds to each counter in one write.
 *                      A deploy event may also carry the GitHub login that approved the
 *                      glassops-deploy environment (1 to 39 letters, digits or single hyphens,
 *                      else dropped) and the gate checks as a JSON array of at most 30 rule and
 *                      outcome pairs (an outcome GlassOps writes: pass, fail, skipped,
 *                      waived_by_config or satisfied_by_approval, else the whole list is
 *                      dropped). Both are stored on the run.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/21/2026
 * @Test Class        : [GovernanceEventHandlerTest]
 **/
public with sharing class GovernanceEventHandler {
  public static final String WORKFLOW_DEPLOY = 'deploy';
  public static final String WORKFLOW_HEARTBEAT = 'heartbeat';
  public static final String WORKFLOW_SMOKE = 'smoke';
  public static final String WORKFLOW_SITE = 'site';
  public static final String WORKFLOW_DRILL = 'drill';
  public static final String STATUS_SUCCESS = 'Success';
  public static final String STATUS_FAILURE = 'Failure';
  public static final String STATUS_DENIED = 'Denied';
  public static final Integer MAX_CHECKS = 30;
  public static final Integer MAX_RULE_LENGTH = 100;
  public static final Integer MAX_APPROVER_LENGTH = 39;
  public static final Integer KEEP_PER_WORKFLOW = 60;
  public static final Integer KEEP_GOVERNED_DEPLOYS = 200;
  @TestVisible
  private static final Integer MAX_RETRIES = 2;

  private static final Set<String> WORKFLOWS = new Set<String>{
    WORKFLOW_DEPLOY,
    WORKFLOW_HEARTBEAT,
    WORKFLOW_SMOKE,
    WORKFLOW_SITE,
    WORKFLOW_DRILL
  };
  private static final Map<String, String> STATUSES = new Map<String, String>{
    'success' => STATUS_SUCCESS,
    'failure' => STATUS_FAILURE,
    'denied' => STATUS_DENIED
  };
  // Every outcome a GlassOps PERMIT check can carry. Production's separation of duties check
  // reads satisfied_by_approval, so a list without it would drop every real deploy's checks.
  private static final Set<String> OUTCOMES = new Set<String>{
    'pass',
    'fail',
    'skipped',
    'waived_by_config',
    'satisfied_by_approval'
  };
  private static final Pattern APPROVER_PATTERN = Pattern.compile(
    '[A-Za-z0-9]+(-[A-Za-z0-9]+)*'
  );
  private static final Pattern PERMIT_ID_PATTERN = Pattern.compile(
    '[A-Za-z0-9_.:-]{1,64}'
  );
  private static final String RUN_URL_PREFIX = 'https://github.com/';
  // A retention group name no workflow can have, since workflows hold no colon.
  private static final String GOVERNED_GROUP = 'deploy:governed';
  private static final Pattern SHA_PATTERN = Pattern.compile(
    '[A-Za-z0-9]{1,40}'
  );
  private static final Pattern RUN_ID_PATTERN = Pattern.compile(
    '[A-Za-z0-9_-]{1,40}'
  );

  @TestVisible
  private static Boolean failNextSave = false;
  @TestVisible
  private static Integer lastWriteCount = 0;

  /**
   * @description Entry point for GovernanceEventTrigger. Upserts one row per valid event and
   *              prunes each touched workflow to the newest 60 rows, with governed deploy rows
   *              kept to the newest 200 of their own. A failed save is retried
   *              by the event bus up to MAX_RETRIES times, then the error is rethrown.
   * @param events The event messages delivered to the trigger.
   */
  public static void handle(List<Governance_Event__e> events) {
    if (events == null || events.isEmpty()) {
      return;
    }
    Map<String, Pipeline_Run__c> runsByKey = toRuns(events);
    if (runsByKey.isEmpty()) {
      return;
    }
    try {
      save(runsByKey);
    } catch (DmlException e) {
      if (EventBus.TriggerContext.currentContext().retries < MAX_RETRIES) {
        throw new EventBus.RetryableException(
          'Pipeline_Run__c save failed, retrying: ' + e.getMessage()
        );
      }
      throw e;
    }
  }

  // Later events in the same batch win for the same key.
  private static Map<String, Pipeline_Run__c> toRuns(
    List<Governance_Event__e> events
  ) {
    Map<String, Pipeline_Run__c> runsByKey = new Map<String, Pipeline_Run__c>();
    for (Governance_Event__e event : events) {
      Pipeline_Run__c run = toRun(event);
      if (run != null) {
        runsByKey.put(run.Run_Key__c, run);
      }
    }
    return runsByKey;
  }

  @TestVisible
  private static Pipeline_Run__c toRun(Governance_Event__e event) {
    String workflow = event.Workflow__c?.trim()?.toLowerCase();
    String status = STATUSES.get(event.Status__c?.trim()?.toLowerCase());
    String runId = event.Run_Id__c?.trim();
    if (
      !WORKFLOWS.contains(workflow) ||
      status == null ||
      !matches(RUN_ID_PATTERN, runId)
    ) {
      return null;
    }
    String sha = event.Commit_Sha__c?.trim();
    String url = event.Run_Url__c?.trim();
    String permitId = event.Permit_Id__c?.trim();
    Boolean testsValid = validTestResult(
      event.Tests_Run__c,
      event.Tests_Passed__c,
      event.Org_Coverage__c
    );
    Boolean jestValid = validJestResult(
      event.Jest_Tests_Run__c,
      event.Jest_Tests_Passed__c
    );
    return new Pipeline_Run__c(
      Run_Key__c = workflow + ':' + runId,
      Workflow__c = workflow,
      Status__c = status,
      Run_Id__c = runId,
      Run_Url__c = isRunUrl(url) ? url : null,
      Commit_Sha__c = matches(SHA_PATTERN, sha) ? sha : null,
      Completed_At__c = event.Completed_At__c,
      Permit_Id__c = matches(PERMIT_ID_PATTERN, permitId) ? permitId : null,
      Approver__c = validApprover(event.Approver__c?.trim()),
      Gate_Checks__c = validChecks(event.Gate_Checks__c),
      Tests_Run__c = testsValid ? event.Tests_Run__c : null,
      Tests_Passed__c = testsValid ? event.Tests_Passed__c : null,
      Org_Coverage__c = testsValid ? event.Org_Coverage__c : null,
      Jest_Tests_Run__c = jestValid ? event.Jest_Tests_Run__c : null,
      Jest_Tests_Passed__c = jestValid ? event.Jest_Tests_Passed__c : null,
      Jest_Coverage__c = jestValid && validCoverage(event.Jest_Coverage__c)
        ? event.Jest_Coverage__c
        : null
    );
  }

  // A GitHub login: 1 to 39 letters, digits or single hyphens, never starting or ending with one.
  @TestVisible
  private static String validApprover(String login) {
    return String.isNotBlank(login) &&
      login.length() <= MAX_APPROVER_LENGTH &&
      APPROVER_PATTERN.matcher(login).matches()
      ? login
      : null;
  }

  // The checks are kept only as a whole. A list of at most 30 rule and outcome pairs with known
  // outcomes is stored again in a fixed shape, and anything else is dropped to null so a
  // half valid list never reads as the full gate.
  @TestVisible
  private static String validChecks(String raw) {
    if (String.isBlank(raw)) {
      return null;
    }
    List<Object> parsed;
    try {
      parsed = (List<Object>) JSON.deserializeUntyped(raw);
    } catch (Exception e) {
      return null;
    }
    if (parsed.size() > MAX_CHECKS) {
      return null;
    }
    // 30 pairs of at most 100 characters of rule stay under the 4000 of the field.
    List<String> clean = new List<String>();
    for (Object item : parsed) {
      String pair = cleanCheck(item);
      if (pair == null) {
        return null;
      }
      clean.add(pair);
    }
    return '[' + String.join(clean, ',') + ']';
  }

  private static String cleanCheck(Object item) {
    if (!(item instanceof Map<String, Object>)) {
      return null;
    }
    Map<String, Object> raw = (Map<String, Object>) item;
    Object rule = raw.get('rule');
    Object outcome = raw.get('outcome');
    if (
      !(rule instanceof String) ||
      !(outcome instanceof String) ||
      String.isBlank((String) rule) ||
      ((String) rule).length() > MAX_RULE_LENGTH ||
      !OUTCOMES.contains((String) outcome)
    ) {
      return null;
    }
    return '{"rule":' +
      JSON.serialize(((String) rule).trim()) +
      ',"outcome":' +
      JSON.serialize((String) outcome) +
      '}';
  }

  // The Jest pair is judged on its own. A deploy can report Apex without Jest and the other
  // way round, so one pair being absent or broken never drops the other.
  @TestVisible
  private static Boolean validJestResult(
    Decimal testsRun,
    Decimal testsPassed
  ) {
    return testsRun != null &&
      testsPassed != null &&
      testsRun > 0 &&
      testsRun == testsRun.round(System.RoundingMode.DOWN) &&
      testsPassed >= 0 &&
      testsPassed == testsPassed.round(System.RoundingMode.DOWN) &&
      testsPassed <= testsRun;
  }

  // The Jest coverage rides with a valid Jest pair and must be a percentage.
  @TestVisible
  private static Boolean validCoverage(Decimal coverage) {
    return coverage != null && coverage >= 0 && coverage <= 100;
  }

  // All three values arrive together from one test run, or none of them is kept.
  @TestVisible
  private static Boolean validTestResult(
    Decimal testsRun,
    Decimal testsPassed,
    Decimal coverage
  ) {
    return testsRun != null &&
      testsPassed != null &&
      coverage != null &&
      testsRun > 0 &&
      testsRun == testsRun.round(System.RoundingMode.DOWN) &&
      testsPassed >= 0 &&
      testsPassed == testsPassed.round(System.RoundingMode.DOWN) &&
      testsPassed <= testsRun &&
      coverage >= 0 &&
      coverage <= 100;
  }

  private static Boolean matches(Pattern valuePattern, String value) {
    return String.isNotBlank(value) && valuePattern.matcher(value).matches();
  }

  private static Boolean isRunUrl(String url) {
    return String.isNotBlank(url) &&
      url.length() <= 255 &&
      url.startsWith(RUN_URL_PREFIX) &&
      !url.containsWhitespace();
  }

  private static void save(Map<String, Pipeline_Run__c> runsByKey) {
    RunStore store = new RunStore();
    List<Pipeline_Run__c> changed = new List<Pipeline_Run__c>();
    Map<String, Pipeline_Run__c> existingByKey = store.byKeys(
      runsByKey.keySet()
    );
    Set<String> workflows = new Set<String>();
    for (Pipeline_Run__c run : runsByKey.values()) {
      Pipeline_Run__c existing = existingByKey.get(run.Run_Key__c);
      run.Permit_Id__c = effectivePermit(run, existing);
      if (existing == null || !sameValues(existing, run)) {
        changed.add(run);
        workflows.add(run.Workflow__c);
      }
    }
    lastWriteCount = changed.size();
    if (changed.isEmpty()) {
      return;
    }
    if (failNextSave) {
      failNextSave = false;
      throw new DmlException('Forced failure for the retry test');
    }
    countNewGovernedDeploys(changed, existingByKey);
    countNewDeployRuns(changed, existingByKey);
    store.upsertRuns(changed);
    store.deleteRuns(beyondRetention(store.newestFirst(workflows)));
  }

  // Only a successful deploy run or a denied drill run keeps a permit id. A run already stored with one keeps it, so
  // a replay that drops it or flips the status never makes the run count a second time.
  private static String effectivePermit(
    Pipeline_Run__c run,
    Pipeline_Run__c existing
  ) {
    if (existing != null && String.isNotBlank(existing.Permit_Id__c)) {
      return existing.Permit_Id__c;
    }
    Boolean keeps =
      (run.Workflow__c == WORKFLOW_DEPLOY && run.Status__c == STATUS_SUCCESS) ||
      (run.Workflow__c == WORKFLOW_DRILL &&
      run.Status__c == STATUS_DENIED);
    return keeps ? run.Permit_Id__c : null;
  }

  // Adds one to the running total for each deploy run that now has a permit id and had none before.
  // A drill row holds a deny id in the same field and is never counted.
  // When the counter cannot be written, the runs are stored without their permit ids so a replay
  // counts them. The counter write is in the event transaction, so a retry rolls it back.
  private static void countNewGovernedDeploys(
    List<Pipeline_Run__c> changed,
    Map<String, Pipeline_Run__c> existingByKey
  ) {
    List<Pipeline_Run__c> newlyGoverned = new List<Pipeline_Run__c>();
    for (Pipeline_Run__c run : changed) {
      Pipeline_Run__c existing = existingByKey.get(run.Run_Key__c);
      Boolean alreadyCounted =
        existing != null && String.isNotBlank(existing.Permit_Id__c);
      if (
        run.Workflow__c == WORKFLOW_DEPLOY &&
        String.isNotBlank(run.Permit_Id__c) &&
        !alreadyCounted
      ) {
        newlyGoverned.add(run);
      }
    }
    if (
      newlyGoverned.isEmpty() ||
      UsageCounterWriter.record(
        UsageCounterWriter.KIND_GLASSOPS_DEPLOY,
        newlyGoverned.size()
      )
    ) {
      return;
    }
    for (Pipeline_Run__c run : newlyGoverned) {
      run.Permit_Id__c = null;
    }
  }

  // Adds one to the running total of production deploys recorded for each deploy run stored for
  // the first time, success or failure. A run already stored is never counted again.
  private static void countNewDeployRuns(
    List<Pipeline_Run__c> changed,
    Map<String, Pipeline_Run__c> existingByKey
  ) {
    Integer newRuns = 0;
    for (Pipeline_Run__c run : changed) {
      if (
        run.Workflow__c == WORKFLOW_DEPLOY &&
        !existingByKey.containsKey(run.Run_Key__c)
      ) {
        newRuns++;
      }
    }
    if (newRuns > 0) {
      // record() logs its own failure. I store the runs either way.
      UsageCounterWriter.record(
        UsageCounterWriter.KIND_PRODUCTION_DEPLOY,
        newRuns
      );
    }
  }

  private static Boolean sameValues(
    Pipeline_Run__c existing,
    Pipeline_Run__c incoming
  ) {
    return existing.Status__c == incoming.Status__c &&
      existing.Run_Url__c == incoming.Run_Url__c &&
      existing.Commit_Sha__c == incoming.Commit_Sha__c &&
      existing.Completed_At__c == incoming.Completed_At__c &&
      existing.Permit_Id__c == incoming.Permit_Id__c &&
      existing.Approver__c == incoming.Approver__c &&
      existing.Gate_Checks__c == incoming.Gate_Checks__c &&
      existing.Tests_Run__c == incoming.Tests_Run__c &&
      existing.Tests_Passed__c == incoming.Tests_Passed__c &&
      existing.Org_Coverage__c == incoming.Org_Coverage__c &&
      existing.Jest_Tests_Run__c == incoming.Jest_Tests_Run__c &&
      existing.Jest_Tests_Passed__c == incoming.Jest_Tests_Passed__c &&
      existing.Jest_Coverage__c == incoming.Jest_Coverage__c;
  }

  // Rows arrive grouped by workflow, newest first. Governed deploy rows are counted in a group of
  // their own, so everything past the 200th governed deploy row and past the 60th of every other
  // group goes.
  @TestVisible
  private static List<Pipeline_Run__c> beyondRetention(
    List<Pipeline_Run__c> rows
  ) {
    List<Pipeline_Run__c> extra = new List<Pipeline_Run__c>();
    Map<String, Integer> seenByGroup = new Map<String, Integer>();
    for (Pipeline_Run__c row : rows) {
      Boolean governed = isGoverned(row);
      String retentionGroup = governed ? GOVERNED_GROUP : row.Workflow__c;
      Integer seen = (seenByGroup.get(retentionGroup) ?? 0) + 1;
      seenByGroup.put(retentionGroup, seen);
      if (seen > (governed ? KEEP_GOVERNED_DEPLOYS : KEEP_PER_WORKFLOW)) {
        extra.add(row);
      }
    }
    return extra;
  }

  // The same rule GovernanceController uses to pick governed deploys: a deploy row with a permit id.
  private static Boolean isGoverned(Pipeline_Run__c row) {
    return row.Workflow__c == WORKFLOW_DEPLOY &&
      String.isNotBlank(row.Permit_Id__c);
  }

  /**
   * @description Reads and writes Pipeline_Run__c in system mode and without sharing. The
   *              trigger is the only writer of this object, it runs as the platform's event
   *              user, and pruning has to see every row of a workflow whoever owns it. The
   *              rows hold only public pipeline metadata.
   */
  private without sharing class RunStore {
    private Map<String, Pipeline_Run__c> byKeys(Set<String> keys) {
      Map<String, Pipeline_Run__c> byKey = new Map<String, Pipeline_Run__c>();
      for (Pipeline_Run__c row : [
        SELECT
          Id,
          Run_Key__c,
          Status__c,
          Run_Url__c,
          Commit_Sha__c,
          Completed_At__c,
          Permit_Id__c,
          Approver__c,
          Gate_Checks__c,
          Tests_Run__c,
          Tests_Passed__c,
          Org_Coverage__c,
          Jest_Tests_Run__c,
          Jest_Tests_Passed__c,
          Jest_Coverage__c
        FROM Pipeline_Run__c
        WHERE Run_Key__c IN :keys
        WITH SYSTEM_MODE
      ]) {
        byKey.put(row.Run_Key__c, row);
      }
      return byKey;
    }

    private List<Pipeline_Run__c> newestFirst(Set<String> workflows) {
      return [
        SELECT Id, Workflow__c, Permit_Id__c
        FROM Pipeline_Run__c
        WHERE Workflow__c IN :workflows
        WITH SYSTEM_MODE
        ORDER BY
          Workflow__c,
          Completed_At__c DESC NULLS LAST,
          CreatedDate DESC,
          Id DESC
        LIMIT 10000
      ];
    }

    private void upsertRuns(List<Pipeline_Run__c> runs) {
      Database.upsert(
        runs,
        Pipeline_Run__c.Run_Key__c,
        true,
        AccessLevel.SYSTEM_MODE
      );
    }

    private void deleteRuns(List<Pipeline_Run__c> runs) {
      if (!runs.isEmpty()) {
        Database.delete(runs, true, AccessLevel.SYSTEM_MODE);
      }
    }
  }
}
