// A build for the test of updates keeps its engine out of the real data folder, also when macOS starts it again after the
// update without the variables of the test. The app imports this first, before the data folder of the engine is read.
// Every other build has no such folder, so this does nothing there.
if (__VECDO_TEST_HOME__) process.env.VECDO_HOME = __VECDO_TEST_HOME__
