/**
 * Which Apex calls answer from build time data and which need Salesforce at request time.
 * One list, read by the bundler, the export and the coverage check.
 */

/**
 * Calls that change something or must be read when the visitor asks. A pull request preview's
 * read request that names any of these is refused whole (build/preview-reads.mjs), so keep a
 * call here while its Apex method exists, even after no page imports it.
 */
export const REQUEST_TIME_CALLS = new Set([
  'FooterController.getSystemSnapshot',
  'SiteRedirectController.getRedirect',
  'ContactFormController.submitContact',
  'TestimonialController.submitTestimonial',
  'TestimonialController.submitOwnTestimonial',
  'ApiLabController.generateCoverLetter',
  'ApiLabController.invokeVersioned',
  'ApiLabController.requestEvaluatorToken'
]);

/**
 * Calls a component imports whose wire can never be provisioned on a public page, with the
 * reason. The coverage check accepts these as imported but not exported.
 */
export const UNREACHABLE_CALLS = new Map([
  [
    'SchemaService.getObjectGraph',
    'schemaVisualizer wires it only when its objects property is set, and no page or parent sets it.'
  ],
  ['ApiLabController.invoke', 'No component imports it. apiTester imports invokeVersioned under that name.']
]);

/**
 * Calls the export serves to the build alone, with the reason. No component on a public page
 * may import one, and the coverage check accepts each as served but not imported.
 */
export const BUILD_ONLY_CALLS = new Map([
  [
    'ResumeSnapshotService.getSnapshot',
    'The resume snapshot for the tailored resume. It holds unverified items, so no page reads it and the build writes it under functions/_generated only.'
  ]
]);

export function modeOf(call) {
  return REQUEST_TIME_CALLS.has(call) ? 'request' : 'build';
}
