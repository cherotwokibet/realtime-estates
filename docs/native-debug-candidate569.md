# Owned connected Android debug candidate

20 December 2026 EAT. Synthetic development only; Boniface with Codex.

`MOBILE_PILOT_BUILD_VARIANT=owned-debug-v1` is accepted only with the explicit guest pilot and `NODE_ENV=development`. It gives the candidate a `.connected` native ID, separate URL scheme and Connected Preview label. The original preview IDs and old474 APK stay unchanged. Production/runtime refusal remains in place. Both configured company identities and invalid/production configurations are checked through actual Expo configuration resolution.

The manual **Owned Android debug candidate** workflow prepares a fresh native project from the maintained source on an owned disposable Linux runner. It uses the installed locked Expo template and Gradle debug target, two compilation workers and a bounded heap/deadline. It neither invokes EAS nor supplies production signing credentials. No Android licence auto-acceptance or account/billing change is included. A pre-existing native folder refuses rather than being cleaned or overwritten.

The builder records public configuration, permitted generated package-script changes, APK metadata, Android debug certificate verification, ARM64/x86_64 entries and the APK digest. Prebuild dependency/configuration changes refuse instead of silently changing locked inputs. Child build processes receive a small explicit environment without staff/provider/Actions credentials.

This is a debug candidate requiring the local Metro development server and explicit loopback API4101. It is not a production/offline standalone release. A successful build/package inspection does not establish installation, native screen interaction, physical ARM64 behaviour, hosted accounts or provider delivery. Those fields remain false until separately executed. Existing Expo Go568 results must not be relabeled as this candidate's device checks.

Initial state: configuration tests and mobile typecheck passed locally; actual native compilation is pending. Next dispatch the owned workflow for Realtime, retain its real build/inspection result and any failure, then test the exact produced candidate through the maintained enquiry/retry/background flow and genuine gallery/new-publication/pause behaviour. Preserve the old live service, vendor resources, all14 launch gates and KES10,000 total monthly price; billing stays disabled.

References: [Expo local debug builds](https://docs.expo.dev/guides/local-app-development/), [Expo CLI prebuild](https://docs.expo.dev/more/expo-cli/). The workflow has no production signing or store-submission step.
