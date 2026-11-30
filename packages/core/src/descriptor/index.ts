export {
  DescriptorChecksumError,
  descriptorChecksum,
  withChecksum,
  stripChecksum,
  verifyChecksum,
} from './checksum.js'
export type { ChecksumVerdict } from './checksum.js'

export {
  DescriptorParseError,
  parseDescriptor,
  parseKeyExpression,
  canonicalKeyExpression,
  descriptorKeys,
} from './parse.js'
export type {
  Descriptor,
  ScriptNode,
  KeyExpression,
  RawKey,
  ExtendedKey,
  KeyOrigin,
  ParseOptions,
} from './parse.js'

export { tapTreeLeaves } from './parse.js'

export { KeyFileError, readCosignerKey } from './key-file.js'
export type { TapTree } from './parse.js'

export {
  deriveMultisigAddresses,
  multisigShape,
  findOwnKey,
  MAX_MULTISIG_KEYS,
  repeatedKey,
} from './multisig.js'
export type {
  MultisigAddress,
  MultisigKind,
  MultisigShape,
  DeriveMultisigOptions,
} from './multisig.js'

export { deriveTaprootAddresses, taprootQuorum } from './taproot.js'
export type { TaprootAddress, TaprootQuorum, DeriveTaprootOptions } from './taproot.js'

export {
  importCoordinatorFile,
  joinBranches,
  exportBundle,
  CoordinatorFormatError,
} from './coordinator.js'
export type {
  CoordinatorImport,
  CoordinatorFormat,
  ImportedDescriptor,
  BundleOptions,
} from './coordinator.js'

export { deriveQuorumAddresses } from './quorum-addresses.js'
export type { QuorumAddress, DeriveQuorumOptions } from './quorum-addresses.js'
