/**
 * @description Wrong on purpose. The plain http address below is a severity 2 finding for the Code
 *              Analyzer (ApexInsecureEndpoint), and the code-analysis governance drill scans this
 *              folder to show the gate denies one (.github/glassops/drill-code-analysis.yaml). The
 *              folder is outside every package, so this class never deploys, and the pull request
 *              scan and the production gate read packages only.
 */
public with sharing class DrillFinding {
  public static HttpRequest build() {
    HttpRequest request = new HttpRequest();
    request.setEndpoint('http://example.com/drill');
    request.setMethod('GET');
    return request;
  }
}
