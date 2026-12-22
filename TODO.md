# Repository cleanup

After the loader and authentication changes land, tackle these in order.

- [ ] Move Docker startup, readiness checks and shutdown into the existing Python integration harness. Replace both PowerShell scripts and the workflow's PowerShell steps. Keep volume deletion explicit and test on Windows and Linux.
- [ ] Rename `fabric-mod/` to `mod/`. Update Gradle paths, CI, test fixtures, docs and packaging together. Keep released jar names stable.
- [ ] Consolidate the loader versions and CI selections used by Gradle and the smoke tests. Check that every selected loader and Minecraft version has a matching artifact.
- [ ] Add a repeatable packaging command for the Panel ZIP, mod bundle and checksums. Test the Panel ZIP through the plugin importer.
- [ ] Separate the reusable local test stack from the disposable CI fixture. Stop printing test credentials and document which data survives teardown.
- [ ] Review tracked files and ignore rules for generated output, copied sources and outdated setup notes. Verify a clean checkout builds without local research files.
- [ ] Re-run the frontend tests, live console test and manual Minecraft matrix. Confirm the dropdown appearance, keyboard controls and command history are unchanged.
