import { setDiagSinkForTest } from "../../lib/diag.ts";

// A test run never writes the real agent dir's diag log; a test that asserts
// on diagnostic lines installs its own sink and puts this one back.
setDiagSinkForTest(() => {});
