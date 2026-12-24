// Re-exports of lib-fints internals that the package's "exports" map hides.
//
// lib-fints only exposes `.` in its exports field, so the segment-definition
// machinery needed to add HKCCS / HKIPZ / HKVMK (see fints-sepa.ts and
// fints-pending.ts), and the statement interactions and CAMT parser that
// fints-statements.ts builds on, are unreachable through a bare specifier.
// A relative path bypasses the exports gate — Node resolves it as a plain
// file, and the bundler
// resolves it to the same absolute paths as `import 'lib-fints'`, so the
// library's module-level segment registry stays a single instance.
//
// This file is plain JavaScript on purpose: the deep .js files ship no
// colocated declarations (lib-fints keeps them under dist/types/). The
// hand-written fints-internals.d.ts next to it points TypeScript at those.

export { SegmentDefinition } from '../node_modules/lib-fints/dist/segmentDefinition.js';
export { AlphaNumeric } from '../node_modules/lib-fints/dist/dataElements/AlphaNumeric.js';
export { Binary } from '../node_modules/lib-fints/dist/dataElements/Binary.js';
export { Numeric } from '../node_modules/lib-fints/dist/dataElements/Numeric.js';
export { YesNo } from '../node_modules/lib-fints/dist/dataElements/YesNo.js';
export { AccountGroup } from '../node_modules/lib-fints/dist/dataGroups/Account.js';
export { DataGroup } from '../node_modules/lib-fints/dist/dataGroups/DataGroup.js';
export { InternationalAccountGroup } from '../node_modules/lib-fints/dist/dataGroups/InternationalAccount.js';
export { CustomerOrderInteraction } from '../node_modules/lib-fints/dist/interactions/customerInteraction.js';
export { StatementInteractionCAMT } from '../node_modules/lib-fints/dist/interactions/statementInteractionCAMT.js';
export { StatementInteractionMT940 } from '../node_modules/lib-fints/dist/interactions/statementInteractionMT940.js';
export { CreditCardStatementInteraction } from '../node_modules/lib-fints/dist/interactions/creditcardStatementInteraction.js';
export { CreditCardStatementInteractionHKKKU } from '../node_modules/lib-fints/dist/interactions/creditcardStatementInteractionHKKKU.js';
export { CamtParser } from '../node_modules/lib-fints/dist/camtParser.js';
export { TanMediaInteraction } from '../node_modules/lib-fints/dist/interactions/tanMediaInteraction.js';
export { registerSegmentDefinition } from '../node_modules/lib-fints/dist/segments/registry.js';
export { internationalAccount } from '../node_modules/lib-fints/dist/accountDescriptor.js';
export { encode as encodeSegment } from '../node_modules/lib-fints/dist/segment.js';
export { splitBySeparator } from '../node_modules/lib-fints/dist/parser.js';
