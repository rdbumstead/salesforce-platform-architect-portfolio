/**
 * @description       : One model call of the site's checked cover letter. The Pages Function
 *                      picks the records, builds the prompt and checks every sentence of the
 *                      answer. This class only runs the prompt through the one provider chain
 *                      (ContentGenerationController.dispatch): Agentforce, then Gemini. There is
 *                      no template here, because the site writes its own when no model answers.
 *                      A letter is two steps. draft writes it and check asks about its sentences.
 *                      Each step has its own per minute limit, so a check can never be refused
 *                      because drafts used the limit up. Only a draft counts as a letter.
 *                      The prompt is free text, so only SiteActionsResource calls this, after it
 *                      has checked the Site_Edge_Actions permission. It is not an API path.
 *                      Agentforce runs as the edge user, who needs Prompt Template User. Without
 *                      it that attempt fails and Gemini answers.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/29/2026
 * @Test Class        : [SiteLetterStepTest]
 **/
public with sharing class SiteLetterStep {
  public static final String STEP_DRAFT = 'draft';
  public static final String STEP_CHECK = 'check';
  /** Not a papi-ai key, so the footer counts a letter once and not once per step. */
  public static final String CHECK_RATE_KEY = 'site-letter-check:cover-letter';
  public static final String LOG_PATH = 'site:SiteLetterStep.';
  /** Room for the instructions, the records and the longest posting, and little more. */
  public static final Integer MAX_PROMPT_LENGTH = 60000;

  /**
   * @description Runs one step. The provider calls come first and every write after them, so no
   *              DML sits ahead of a callout.
   * @param step draft or check.
   * @param prompt The whole prompt.
   * @return GenerationResult The text, who served it and every attempt. promptShown is left out,
   *         because the caller has the prompt.
   * @throws SiteActionException When the caller is not the edge user, the input is wrong, the
   *         step's limit is reached or no model answered.
   * @example
   * ContentGenerationController.GenerationResult result = SiteLetterStep.run('draft', prompt);
   */
  public static ContentGenerationController.GenerationResult run(
    String step,
    String prompt
  ) {
    if (!SiteEdgeContext.isEdgeCaller()) {
      throw SiteEdgeContext.refusal('This step is for the site only.');
    }
    if (step != STEP_DRAFT && step != STEP_CHECK) {
      throw SiteEdgeContext.refusal('step must be draft or check.');
    }
    if (String.isBlank(prompt) || prompt.length() > MAX_PROMPT_LENGTH) {
      throw SiteEdgeContext.refusal(
        'prompt must be text of at most ' + MAX_PROMPT_LENGTH + ' characters.'
      );
    }
    Boolean isDraft = step == STEP_DRAFT;
    String requestId = UUID.randomUUID().toString();
    Long started = System.currentTimeMillis();
    ApiRequestContext.RateDecision decision = ApiRequestContext.rateLimiter()
      .checkKey(
        isDraft ? ApiLabController.AI_RATE_KEY : CHECK_RATE_KEY,
        ApiRequestContext.aiLimitPerMinute()
      );
    if (!decision.allowed) {
      log(step, 429, requestId, started);
      throw SiteEdgeContext.refusal(ApiLabController.COVER_LETTER_RATE_MESSAGE);
    }

    ContentGenerationController.GenerationResult result;
    try {
      result = ContentGenerationController.dispatch(
        new ContentGenerationController.GenerationRequest(
          prompt,
          new Map<String, Object>(),
          false
        )
      );
    } catch (ContentGenerationController.ContentGenerationException e) {
      ApiRequestContext.commitRateCounts();
      log(step, 503, requestId, started);
      throw SiteEdgeContext.refusal(ApiLabController.NO_PROVIDER_MESSAGE);
    }
    ApiRequestContext.commitRateCounts();
    log(step, 200, requestId, started);
    if (isDraft) {
      // Last of all, and it never throws.
      UsageCounterWriter.record(UsageCounterWriter.KIND_COVER_LETTER);
    }
    result.promptShown = null;
    return result;
  }

  private static void log(
    String step,
    Integer status,
    String requestId,
    Long started
  ) {
    RequestUtil.logRequest(
      LOG_PATH + step,
      status,
      requestId,
      System.currentTimeMillis() - started
    );
  }
}
