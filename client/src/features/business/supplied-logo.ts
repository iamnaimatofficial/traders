// The same artwork the API prints on documents, kept here as well because the
// two are fetched by different things: the browser loads this one, the PDF
// renderer reads its own copy from disk and never touches the web bundle.
import suppliedLogo from '../../../assets/naimat-traders-logo.png';

/** What prints when no logo has been uploaded: the one supplied with the system. */
export const SUPPLIED_LOGO: string = suppliedLogo;
