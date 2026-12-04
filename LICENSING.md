# Licensing

This note records what Scorewright ships, under which terms, and our position
on the most likely licensing question a customer, investor or acquirer will
ask. It is an engineering record, not legal advice.

## What ships

| Part | Terms | Notes |
| --- | --- | --- |
| Scorewright's own code (`src/`, `scripts/`) | Apache-2.0 (root `LICENSE`) | Original work. |
| Basic Pitch inference code and model weights (`@spotify/basic-pitch` 1.0.1, `public/model/`) | Apache-2.0, © Spotify AB | Redistributed unmodified and byte-identical to the npm package. |
| TensorFlow.js 3.21.0 (core, converter, CPU/WebGL backends, data, layers) | Apache-2.0, © Google LLC | Runs the model in a Web Worker. |
| React / React DOM 18.3.1 | MIT, © Meta Platforms, Inc. and affiliates | UI only. |

No GPL, AGPL or other copyleft code is bundled. `@tonejs/midi`, `midi-file`
and the Python training dependencies of Basic Pitch are present in the
dependency tree but tree-shaken out of the production bundle.

Apache-2.0 covers commercial use, modification and redistribution, and
includes an express patent grant. Section 6 grants no trademark rights, so
"Spotify", "Basic Pitch" and the Spotify logo are used only to attribute the
software and are not used in Scorewright's name, branding or marketing.

## How the obligations are met

- `LICENSE` is the full Apache License 2.0 text, at the repository root and
  shipped with every build.
- `NOTICE` reproduces Spotify's upstream attribution notice in full and adds
  the TensorFlow.js and React notices. Apache-2.0 §4(d) requires the notices
  to travel with the work.
- The app exposes an **Open-source licences** dialog from the header. It lists
  each component, its copyright holder and licence, and renders the exact
  contents of `LICENSE` and `NOTICE` (imported with Vite's `?raw`), so an
  attribution is visible in the running product, not only in the repository.
- Basic Pitch code and weights are unmodified. If we ever patch either, the
  modified files must carry prominent change notices (§4(b)) and the change
  must be recorded here.

`LICENSE` currently licenses Scorewright's own code under Apache-2.0 as well.
If the product is later closed-source, the root licence can become a
proprietary EULA; the third-party notices and in-app attribution must stay.

## The MAESTRO training-data question

**The question.** Basic Pitch's model was trained by Spotify on a mixture of
public datasets, and at least one of them — MAESTRO — is published by Google
under CC BY-NC-SA 4.0, which restricts commercial use and imposes
share-alike. If Scorewright is used commercially, does that non-commercial
term reach the model weights we bundle?

**The facts we rely on.**

- Spotify publishes the weights under Apache-2.0: the repository `LICENSE`,
  the `"license": "Apache-2.0"` field in the npm package, and the
  `apache-2.0` tag on the Hugging Face model card. The card also lists the
  training corpora (`guitarset`, `iKala`, `Maestro`, `MedleyDBPitch`,
  `Slakh`).
- We do not ship MAESTRO audio, MIDI or annotations, do not train or
  fine-tune on MAESTRO, and do not offer a dataset download.
- We ship the exact weights Spotify published, unmodified, as a downstream
  redistributor.

**Our position.** We rely on Spotify's express Apache-2.0 grant for the
released weights, not on MAESTRO's licence. MAESTRO's CC BY-NC-SA terms
govern MAESTRO and works derived from it; we receive the weights from
Spotify, which trained and separately licensed them, and Apache-2.0 gives us
the commercial-use, modification and redistribution rights we need. The
non-commercial term is therefore not a term of our distribution chain. We do
not claim the model was trained only on permissively licensed audio, and we
do not present the weights as our own.

**Residual risk.** Whether trained model weights are a "derivative work" of
their training data is legally unsettled. A rights holder could argue that
some protected expression persists in the weights and that the NC term
follows them. We judge that risk to be low for an inference-only product
redistributing an unmodified model under its publisher's Apache-2.0 grant,
but it is not zero, and it is a legal characterisation rather than a settled
rule. It is a diligence item to disclose, not a blocker to shipping.

**What would change the position.** A court ruling treating weights as
derivatives of NC training data; a change to the model's published licence;
evidence that Spotify's grant did not cover the weights; or a customer
contract that warrants a permissive-only training chain. In any of those
cases we would stop relying on the current model.

**Mitigation already in place.** Model provenance is fixed and reproducible
(the files in `public/model/` are byte-identical to the npm package), the
attribution chain ships in `NOTICE` and in the app, and inference is behind
the `Transcriber` interface in `src/lib/transcribe/client.ts`, so the model
can be replaced without touching the notation, editing or export pipeline.
If a clean chain is required, the replacement is a model trained only on
permissively licensed or first-party recordings, or a build that ships
without a model.

**If asked directly.** Say: the weights are Spotify's, published under
Apache-2.0; we redistribute them unmodified and attribute them; we do not
use MAESTRO or any non-commercial dataset ourselves; the open question is
whether model weights are derivative works of training data, which is
unsettled, and we have a documented path to swap the model if that changes.
