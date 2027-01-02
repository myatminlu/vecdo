# Check a download

You can check that a file of Vecdo was built on GitHub, by the [release workflow](../.github/workflows/release.yml) of this repository, and from which commit. The proof is an [artifact attestation](https://docs.github.com/en/actions/concepts/security/artifact-attestations) of GitHub: a signed note with the SHA-256 of the file, the repository, the workflow and the commit.

**v0.1.10 and all releases before it have no attestation**, so the check fails for their files. Releases made after it have one.

It covers every file of a release: `Vecdo.dmg`, `Vecdo-Intel.dmg`, the installer for Windows, and the files from which an installed Vecdo updates itself.

## With the GitHub CLI

You need [`gh`](https://cli.github.com) 2.97.0 or newer, signed in with any GitHub account (`gh auth login`). `gh --version` shows yours. Older versions have bugs in exactly this command: one [sends your sign-in to a server that should not get it](https://github.com/advisories/GHSA-8xvp-7hj6-mcj9), and two can let a file pass that should not ([one](https://github.com/advisories/GHSA-mm27-mwq9-fr5g), [the other](https://github.com/advisories/GHSA-fgw4-v983-mgp8)).

On a Mac:

```bash
gh attestation verify ~/Downloads/Vecdo.dmg \
  --repo myatminlu/vecdo \
  --signer-workflow myatminlu/vecdo/.github/workflows/release.yml \
  --source-ref refs/heads/main
```

On Windows, in PowerShell, with the name of your file:

```powershell
gh attestation verify "$HOME\Downloads\Vecdo-Setup-<version>.exe" --repo myatminlu/vecdo --signer-workflow myatminlu/vecdo/.github/workflows/release.yml --source-ref refs/heads/main
```

`✓ Verification succeeded!` means that it passed. When it finds no attestation, or says that verifying failed, do not open the file: download it again from the [releases](https://github.com/myatminlu/vecdo/releases), and if it still fails, [report it](../SECURITY.md). An error about signing in or the network says nothing about the file.

`--repo` alone would accept an attestation from any workflow and any branch of this repository. The other two options accept only the release workflow on `main`.

To see the commit and the run that built the file, here on a Mac:

```bash
gh attestation verify ~/Downloads/Vecdo.dmg \
  --repo myatminlu/vecdo \
  --signer-workflow myatminlu/vecdo/.github/workflows/release.yml \
  --source-ref refs/heads/main \
  --format json --jq '.[].verificationResult.signature.certificate | .sourceRepositoryDigest, .runInvocationURI'
```

The commit is the one that the tag of the release points to. When a part of the release was run again, the same commit can show more than once.

## Without the GitHub CLI

Work out the SHA-256 of your file:

```bash
shasum -a 256 ~/Downloads/Vecdo.dmg                              # Mac
```

```powershell
Get-FileHash "$HOME\Downloads\Vecdo-Setup-<version>.exe"         # Windows, in PowerShell
```

Then open the [attestations of this repository](https://github.com/myatminlu/vecdo/attestations), which needs no account, and the one of your release. It lists each file with its SHA-256. Yours has to be the same, where capital and small letters do not matter. Look at **Workflow File** there too: it has to be `.github/workflows/release.yml @ refs/heads/main`.

This is weaker than the command. You compare the numbers yourself, and you trust the page of GitHub instead of checking the signature.

For v0.1.10 and older there is only the SHA-256 that the page of the release shows beside each file. It tells you that your download is the file that is there now, and is not damaged. It does not tell you who put that file there: if somebody replaced the file, the number beside it would change too.

## What it proves, and what it does not

When the check passes, the file is, to the last byte, one that the release workflow of this repository gave out in a run on GitHub from the commit that the attestation names. You can read that commit, the workflow and, while GitHub keeps it, the log of the run.

It does not prove:

- **That the code is safe or has no bugs.** It says where the file comes from, not whether what is in it is good.
- **That the parts from elsewhere are good.** The build takes in packages of npm, Electron and Node.js, and the attestation does not check them.
- **That nobody misused the repository.** Who can change `main` and start a release can also make a file that passes.
- **That Windows trusts the installer.** The installer is not signed, so Windows still shows "Windows protected your PC". On a Mac, the signature and the notarization of Apple are a check of their own, which macOS makes itself.
- **Anything about an app that is installed already.** It checks the file that you downloaded. Vecdo does not look at attestations when it updates itself; what it checks then is under [Updates](../README.md#updates).

## How a release makes them

The jobs that build Vecdo work out the SHA-256 of each finished file, on a Mac after Apple notarized it, and hand it to a job of its own that signs. That job runs no code of the repository and none of npm, so no package that the build installs can sign something else as Vecdo. Before a release is published, the workflow downloads its files once more, compares each with that SHA-256 and runs the command above. If one does not pass, nothing is published.

Attestations are public. The signature, the repository, the workflow, the commit and the address of the run also stay for good in the [public log](https://docs.sigstore.dev/logging/overview/) of Sigstore, which signs them. Nothing about who downloads or checks a file is in them.
