# Pinned browser release acceptance

Use the deployed frontend artifact or build it from the candidate commit. Serve that artifact
from a loopback HTTP address. Start the selected Rholo binary on a fresh, dedicated loopback
dev chain with the disposable Alice fixture wallet funded at genesis. Enable dev mode and
automatic proposals so the install can finalize even while the browser is disconnected.

Create a JSON input file with the values from the reviewed build and local genesis:

| Field | Expected value |
|---|---|
| `frontendSourceSha` | Full 40-hex source commit used to build the served app |
| `frontendSha256` | SHA-256 of the served `index.html` artifact |
| `nodeSourceSha` | Full 40-hex source commit of the selected Rholo binary |
| `nodeBinarySha256` | SHA-256 of that binary |
| `networkId`, `shardId`, `genesisBlockHash` | Expected chain identity, including the 64-hex block-zero hash |

Run the dedicated gate with both HTTP addresses on `127.0.0.1`:

```sh
RHOGOV_NODE=http://127.0.0.1:40403 \
RHOGOV_APP_URL=http://127.0.0.1:41404/index.html \
RHOGOV_RELEASE_CANDIDATE=/path/to/candidate.json \
RHOGOV_RNODE_BINARY=/path/to/rnode \
npm run test:release-candidate
```

The runner refuses missing inputs. Playwright compares the served frontend bytes, frontend
version, local binary, served node version and chain identity with the pins before sending any
deploy. The browser loses a real HTTP response, reloads, recovers the original signature,
and waits for the install's inclusion block to finalize. The JSON evidence in the Playwright output directory captures both
build pins, the deploy and block IDs, the recovered contract addresses and the number of
installation POSTs. This is a local acceptance result for the chosen artifacts.

For reproducible hosted acceptance, dispatch the existing e2e workflow on the candidate
ref with target `localnet-release`. It uses the same pinned D-1 fixture, a fresh loopback
chain, the exact checked-out frontend build and the dedicated acceptance runner. Download
`pinned-release-acceptance` for the manifest and result; a successful run is local fixture
evidence, not public Testnet or Pages authorization.
