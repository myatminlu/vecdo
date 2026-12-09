// Set only in a build for the test of updates (scripts/update-test.mjs), and empty in every other build: the data folder
// of its engine and the feed it reads, also when macOS starts it again after the update, without the variables of the
// test. See electron.vite.config.ts.
declare const __VECDO_TEST_HOME__: string
declare const __VECDO_TEST_FEED__: string
