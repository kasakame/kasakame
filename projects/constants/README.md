# @kasakame/constants

Public, dependency-free protocol, fee, and AVM constants shared by the KasaKame contracts, SDK, CLI, and frontend.

## Install

```bash
npm install @kasakame/constants
```

Node.js 24 or newer, ESM.

## Usage

Runtime consumers import the compiled package (`dist/`):

```ts
import { MAX_TREE_SIZE, ZERO_ROOT_HEX } from '@kasakame/constants'
```

Algorand TypeScript contracts import the `/source` entry (`src/index.ts`) so the Puya compiler inlines compile-time values directly:

```ts
import { MAX_TREE_SIZE } from '@kasakame/constants/source'
```

`dist/` is built from `src/index.ts` with `tsc` and committed so `file:` workspace consumers install without a build step; rebuild and commit `dist/` with any `src/` change.

## Contents

Single `src/index.ts` of direct `export const` declarations grouped by domain:

- **Units and claim tree:** microAlgos per ALGO, `MAX_UINT64`, `MAX_TREE_SIZE`, zero root, leaf domain.
- **Campaign bounds and durations:** goal, pledge, title, metadata URI, duration, refund window.
- **Storage costs:** box MBR inputs, registration deposit, campaign box MBR, platform storage reserve.
- **Fees and group totals:** base fee, inner-transaction counts, extra fees, call and group totals.
- **OpUp budget:** pledge/spend cost formulas and take coefficients.
- **AVM program and app MBR inputs:** page size, extra pages, account base, app MBR coefficients.
- **Protocol encodings:** campaign and vault statuses, packed vault box offsets, box prefixes, byte sizes.

| Encoding | Value |
| --- | --- |
| Campaign status | `0` Open, `1` Failed, `2` Claimed |
| Vault box status | `01` Open, `02` Failed, `03` Claimed |
| Vault box | 65 bytes: `paidIn` 0, `paidOut` 8, `root` 16, `n` 48, `status` 56, `settledAt` 57 |
| Leaf domain | `0x01` |
| Box key | 1-byte prefix (`c` vault campaign, `r` Registry registration) + 8-byte big-endian app ID |
| Box MBR | `2,500 + 400 × (key bytes + value bytes)` µA |

On-chain 64-bit amounts and caps use `bigint`; counts, byte sizes, seconds, page sizes, and OpUp coefficients use `number`. Contracts convert at the AVM boundary with `Uint64(...)`.

## Documentation

- [Repository](https://github.com/kasakame/kasakame)
- [Protocol documentation](https://github.com/kasakame/kasakame/blob/main/docs/claim-tree-protocol.md)
- [Limits and sizes](https://github.com/kasakame/kasakame/blob/main/docs/limits.md)
- [Issues](https://github.com/kasakame/kasakame/issues)

## License

MIT. See [LICENSE](https://github.com/kasakame/kasakame/blob/main/projects/constants/LICENSE).
