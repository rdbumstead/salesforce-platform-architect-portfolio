/**
 * @description       : Agent action "Get Repo Facts" for the Portfolio Guide Agent.
 *                      Returns what my two public GitHub repositories say about themselves, as
 *                      JSON the agent reads: the opening of the README, the latest final
 *                      release and, for a keyword, the architecture decisions that match. Each
 *                      part carries the address it came from, and the answer carries the date
 *                      the copy was read so the agent can say when its information is from.
 *                      The data is the static resource Portfolio_Repo_Facts, a copy I refresh
 *                      with scripts/repo-facts.js and review in a pull request, so only text I
 *                      chose reaches the agent. Nothing is read from GitHub at run time and no
 *                      object is queried, so there is no Query_Definition record for it.
 *                      An optional repository name keeps the repositories whose name holds it
 *                      and returns both when none does. An optional keyword phrase keeps the
 *                      decisions whose title or text holds one of its words. Read only. Email
 *                      and phone shapes are removed from every text.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/19/2026
 * @Test Class        : [PortfolioAgentRepoFactsTest]
 **/
public with sharing class PortfolioAgentRepoFacts {
  private static final String RESOURCE_NAME = 'Portfolio_Repo_Facts';
  /** Decisions returned at most for one repository. */
  public static final Integer MAX_DECISIONS = 5;

  /** Set by a test so it does not depend on the text of the real file. */
  @TestVisible
  private static String jsonOverride;

  /**
   * @description What the agent passes in.
   */
  public class Request {
    @InvocableVariable(
      label='Repository'
      description='Optional. A repository name such as glassops or portfolio. Leave blank for both repositories.'
      required=false
    )
    public String repository;

    @InvocableVariable(
      label='Keyword'
      description='Optional. Words from the question, such as release or pipeline, to pick the decisions that mention them.'
      required=false
    )
    public String keyword;
  }

  /**
   * @description What the agent gets back.
   */
  public class Response {
    @InvocableVariable(
      label='Repository facts (JSON)'
      description='The date the information was read, then for each repository its summary, latest release and matching decisions, each with its source address.'
    )
    public String factsJson;
  }

  /**
   * @description One decision as the agent reads it.
   */
  public class DecisionView {
    public String title;
    public String decision;
    public String sourceUrl;
  }

  /**
   * @description The latest final release as the agent reads it.
   */
  public class ReleaseView {
    public String tag;
    /** The release date. Named releasedOn because date is a reserved word in Apex. */
    public String releasedOn;
    public String notes;
    public String sourceUrl;
  }

  /**
   * @description One repository as the agent reads it.
   */
  public class RepoView {
    public String name;
    public String sourceUrl;
    public String summary;
    public ReleaseView latestRelease;
    public List<DecisionView> decisions;
  }

  /**
   * @description The whole answer for one request.
   */
  public class FactsView {
    public String readAt;
    /** A ready made line that says when the information is from, to use as it is. */
    public String readAtLine;
    public List<RepoView> repositories;
  }

  /**
   * @description Returns the repository facts once per request.
   * @param requests One request per agent call.
   * @return List<Response> One response per request, in order.
   */
  @InvocableMethod(
    label='Get Repo Facts'
    description='Returns what Ryan Bumstead\'s public GitHub repositories say about themselves: the README summary, the latest release and the matching architecture decisions, with the date the information was read. Read only.'
    category='Portfolio'
  )
  public static List<Response> getFacts(List<Request> requests) {
    List<Response> responses = new List<Response>();
    List<Request> safeRequests = requests ?? new List<Request>();
    if (safeRequests.isEmpty()) {
      return responses;
    }
    Map<String, Object> source = load();
    for (Request request : safeRequests) {
      Response response = new Response();
      response.factsJson = JSON.serialize(
        pick(source, request?.repository, request?.keyword),
        true
      );
      responses.add(response);
    }
    return responses;
  }

  /**
   * @description The facts for one request.
   * @param source The parsed copy.
   * @param repository A repository name or part of one, or blank for all.
   * @param keyword Words to match decisions against, or blank.
   * @return FactsView The answer.
   */
  @TestVisible
  private static FactsView pick(
    Map<String, Object> source,
    String repository,
    String keyword
  ) {
    FactsView view = new FactsView();
    view.repositories = new List<RepoView>();
    view.readAt = text(source.get('readAt'));
    if (view.readAt != null) {
      view.readAtLine =
        'Information from the repositories as read on ' +
        view.readAt +
        '.';
    }
    List<RepoView> all = new List<RepoView>();
    for (Object item : asList(source.get('repos'))) {
      all.add(toView((Map<String, Object>) item, keyword));
    }
    for (RepoView repoView : all) {
      if (
        String.isNotBlank(repository) &&
        (repoView.name ?? '').containsIgnoreCase(repository.trim())
      ) {
        view.repositories.add(repoView);
      }
    }
    if (view.repositories.isEmpty()) {
      view.repositories = all;
    }
    return view;
  }

  private static RepoView toView(Map<String, Object> repo, String keyword) {
    RepoView view = new RepoView();
    view.name = text(repo.get('name'));
    view.sourceUrl = link(repo.get('url'));
    view.summary = text(repo.get('summary'));
    Object release = repo.get('latestRelease');
    if (release instanceof Map<String, Object>) {
      Map<String, Object> found = (Map<String, Object>) release;
      ReleaseView releaseView = new ReleaseView();
      releaseView.tag = text(found.get('tag'));
      releaseView.releasedOn = text(found.get('date'));
      releaseView.notes = text(found.get('notes'));
      releaseView.sourceUrl = link(found.get('url'));
      view.latestRelease = releaseView;
    }
    view.decisions = new List<DecisionView>();
    for (Object item : asList(repo.get('decisions'))) {
      Map<String, Object> found = (Map<String, Object>) item;
      DecisionView decision = new DecisionView();
      decision.title = text(found.get('title'));
      decision.decision = text(found.get('decision'));
      decision.sourceUrl = link(found.get('url'));
      if (
        view.decisions.size() < MAX_DECISIONS &&
        PortfolioAgentText.matches(
          (decision.title ?? '') + ' ' + (decision.decision ?? ''),
          keyword
        )
      ) {
        view.decisions.add(decision);
      }
    }
    return view;
  }

  private static Map<String, Object> load() {
    String body = jsonOverride;
    if (body == null) {
      List<StaticResource> found = [
        SELECT Body
        FROM StaticResource
        WHERE Name = :RESOURCE_NAME
        WITH SYSTEM_MODE
        LIMIT 1
      ];
      body = found.isEmpty() ? null : found[0].Body.toString();
    }
    if (String.isBlank(body)) {
      return new Map<String, Object>();
    }
    try {
      return (Map<String, Object>) JSON.deserializeUntyped(body);
    } catch (Exception e) {
      return new Map<String, Object>();
    }
  }

  private static List<Object> asList(Object value) {
    return value instanceof List<Object>
      ? (List<Object>) value
      : new List<Object>();
  }

  private static String text(Object value) {
    return value instanceof String
      ? PortfolioAgentText.clean((String) value)
      : null;
  }

  // Only a web address the copy holds is passed on, so the agent never makes one up.
  private static String link(Object value) {
    String address = value instanceof String ? ((String) value).trim() : null;
    return address != null && address.startsWith('https://') ? address : null;
  }
}
