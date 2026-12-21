import { MAX_PLEDGE_MICRO_ALGOS, MAX_TITLE_BYTES, MICRO_ALGOS_PER_ALGO, MIN_PLEDGE_MICRO_ALGOS } from '@kasakame/constants'
import type { Static } from '@sinclair/typebox'
import { Type } from '@sinclair/typebox'
import algosdk from 'algosdk'
import { isValidCampaignAppId, POSITIVE_DECIMAL_PATTERN } from './campaign-id.ts'
import { cidFromIpfsUri, isCid } from './cid.ts'

const MAX_PROFILE_DISPLAY_NAME = 64
const MAX_PROFILE_AVATAR_CID = 128
const MAX_PROFILE_BIO = 1_000
const MAX_PROFILE_EMAIL = 320
const MAX_BATCH_PROFILE_ADDRESSES = 50
const MAX_REPORT_NOTE = 500
const MAX_CATALOG_LIMIT = 50
const MAX_METADATA_DESCRIPTION = 2_000
const MAX_METADATA_IMAGE = 512
const MAX_METADATA_CATEGORY = 64
const MAX_METADATA_TIERS = 10
const MAX_METADATA_TIER_LABEL = 64
const MAX_METADATA_TIER_DESCRIPTION = 200
const MAX_METADATA_FAQ = 10
const MAX_METADATA_FAQ_QUESTION = 200
const MAX_METADATA_FAQ_ANSWER = 1_000
const MAX_METADATA_LINKS = 10
const MAX_METADATA_LINK_LABEL = 64
const MAX_METADATA_LINK_URL = 512
// Tier amounts are ALGO numbers bounded by the contract's pledge range.
const MIN_TIER_AMOUNT_ALGO = Number(MIN_PLEDGE_MICRO_ALGOS) / Number(MICRO_ALGOS_PER_ALGO)
const MAX_TIER_AMOUNT_ALGO = Number(MAX_PLEDGE_MICRO_ALGOS) / Number(MICRO_ALGOS_PER_ALGO)
const HTTPS_PREFIX = 'https://'
const HTTPS_PROTOCOL = 'https:'
const CATALOG_OFFSET_PATTERN = /^(?:0|[1-9]\d*)$/u
// eslint-disable-next-line regexp/no-super-linear-backtracking -- the schema caps email at 320 chars, so backtracking is not exploitable.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u
// eslint-disable-next-line no-control-regex -- control characters are exactly what this validation rejects.
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/u
// Multiline text allows LF and CR; reject the remaining C0/C1 control characters.
// eslint-disable-next-line no-control-regex -- control characters are exactly what this validation rejects.
const MULTILINE_CONTROL_CHARS = /[\u0000-\u0009\v\f\u000E-\u001F\u007F-\u009F]/u

interface FormatRegistrar {
  addFormat: (name: string, validate: (value: string) => boolean) => unknown
}

/**
 * Whether a value is a single-line text field without control characters.
 *
 * @param value Candidate text.
 * @returns True when the value has no control characters.
 */
function isSingleLineText(value: string): boolean {
  return !CONTROL_CHARS.test(value)
}

/**
 * Whether a value is multiline text without control characters other than LF and CR.
 *
 * @param value Candidate text.
 * @returns True when the value has no disallowed control characters.
 */
function isMultilineText(value: string): boolean {
  return !MULTILINE_CONTROL_CHARS.test(value)
}

/**
 * True for an `ipfs://` URI carrying a CID; stricter than the frontend cover renderer, which also accepts safe paths on externally pinned metadata.
 *
 * @param value Image field value.
 * @returns True for an IPFS image URI.
 */
function isIpfsImage(value: string): boolean {
  return cidFromIpfsUri(value) !== undefined
}

function isEmail(value: string): boolean {
  return value.length <= MAX_PROFILE_EMAIL && !CONTROL_CHARS.test(value) && EMAIL_PATTERN.test(value)
}

function isHttpsUrl(value: string): boolean {
  const trimmed = value.trim()
  if (CONTROL_CHARS.test(value) || !trimmed.startsWith(HTTPS_PREFIX)) return false
  try {
    return new URL(trimmed).protocol === HTTPS_PROTOCOL
  } catch {
    return false
  }
}

/**
 * Register custom string formats used by the backend request schemas.
 *
 * @param ajv Ajv instance created by Fastify.
 */
function addSchemaFormats(ajv: FormatRegistrar): void {
  ajv.addFormat('algorand-address', (value) => algosdk.isValidAddress(value))
  ajv.addFormat('campaign-app-id', (value) => isValidCampaignAppId(value))
  ajv.addFormat('campaign-title', (value) => Buffer.byteLength(value, 'utf8') <= MAX_TITLE_BYTES && !CONTROL_CHARS.test(value))
  ajv.addFormat('catalog-limit', (value) => POSITIVE_DECIMAL_PATTERN.test(value) && Number(value) <= MAX_CATALOG_LIMIT)
  ajv.addFormat('catalog-offset', (value) => CATALOG_OFFSET_PATTERN.test(value) && Number.isSafeInteger(Number(value)))
  ajv.addFormat('https-url', (value) => isHttpsUrl(value))
  ajv.addFormat('ipfs-image-or-empty', (value) => value === '' || isIpfsImage(value))
  ajv.addFormat('cid-or-empty', (value) => value === '' || isCid(value))
  ajv.addFormat('email-or-empty', (value) => value === '' || isEmail(value))
  ajv.addFormat('single-line-text', (value) => isSingleLineText(value))
  ajv.addFormat('multiline-text', (value) => isMultilineText(value))
}

const AlgorandAddressSchema = Type.String({ format: 'algorand-address' })

const ChallengeBodySchema = Type.Object({ address: AlgorandAddressSchema }, { additionalProperties: false })
const ChallengeResponseSchema = Type.Object({ nonce: Type.String(), expiresAt: Type.String() }, { additionalProperties: false })

const VerifyBodySchema = Type.Object(
  {
    address: AlgorandAddressSchema,
    data: Type.String(),
    authenticatorData: Type.String(),
    signature: Type.String(),
  },
  { additionalProperties: false },
)

const VerifyTxnBodySchema = Type.Object({ address: AlgorandAddressSchema, signedTxn: Type.String() }, { additionalProperties: false })
const AddressResponseSchema = Type.Object({ address: Type.String() }, { additionalProperties: false })
const LogoutResponseSchema = Type.Object({ ok: Type.Literal(true) }, { additionalProperties: false })

const ProfileQuerySchema = Type.Object({ address: AlgorandAddressSchema }, { additionalProperties: false })
const BatchProfileQuerySchema = Type.Object(
  {
    addresses: Type.Union([
      AlgorandAddressSchema,
      Type.Array(AlgorandAddressSchema, { minItems: 1, maxItems: MAX_BATCH_PROFILE_ADDRESSES }),
    ]),
  },
  { additionalProperties: false },
)

const ProfileBodySchema = Type.Object(
  {
    display_name: Type.Optional(
      Type.Union([Type.String({ maxLength: MAX_PROFILE_DISPLAY_NAME, format: 'single-line-text' }), Type.Null()]),
    ),
    avatar_cid: Type.Optional(Type.Union([Type.String({ maxLength: MAX_PROFILE_AVATAR_CID, format: 'cid-or-empty' }), Type.Null()])),
    bio: Type.Optional(Type.Union([Type.String({ maxLength: MAX_PROFILE_BIO, format: 'multiline-text' }), Type.Null()])),
    email: Type.Optional(Type.Union([Type.String({ maxLength: MAX_PROFILE_EMAIL, format: 'email-or-empty' }), Type.Null()])),
  },
  { additionalProperties: false },
)

const PublicProfileFields = {
  address: Type.String(),
  display_name: Type.Union([Type.String(), Type.Null()]),
  avatar_cid: Type.Union([Type.String(), Type.Null()]),
  bio: Type.Union([Type.String(), Type.Null()]),
}

const PublicProfileResponseSchema = Type.Object(PublicProfileFields, { additionalProperties: false })
const PublicProfilesResponseSchema = Type.Object({ profiles: Type.Array(PublicProfileResponseSchema) }, { additionalProperties: false })
const PrivateProfileResponseSchema = Type.Object(
  { ...PublicProfileFields, email: Type.Union([Type.String(), Type.Null()]) },
  { additionalProperties: false },
)

const SettingsBodySchema = Type.Object(
  {
    notify_funded: Type.Optional(Type.Boolean()),
    notify_failed: Type.Optional(Type.Boolean()),
    theme: Type.Optional(Type.Union([Type.Literal('light'), Type.Literal('dark'), Type.Literal('system')])),
  },
  { additionalProperties: false },
)

const SettingsResponseSchema = Type.Object(
  { address: Type.String(), notify_funded: Type.Boolean(), notify_failed: Type.Boolean(), theme: Type.String() },
  { additionalProperties: false },
)

const ModerationResponseSchema = Type.Object(
  { addresses: Type.Array(Type.String()), campaign_ids: Type.Array(Type.String()) },
  { additionalProperties: false },
)
const ReportBodySchema = Type.Object(
  {
    appId: Type.String({ format: 'campaign-app-id' }),
    reason: Type.Union([Type.Literal('spam'), Type.Literal('scam'), Type.Literal('abuse'), Type.Literal('other')]),
    note: Type.Optional(Type.String({ maxLength: MAX_REPORT_NOTE, format: 'multiline-text' })),
  },
  { additionalProperties: false },
)
const ReportResponseSchema = Type.Object({ ok: Type.Literal(true) }, { additionalProperties: false })

const MetadataTierSchema = Type.Object(
  {
    amount: Type.Number({ minimum: MIN_TIER_AMOUNT_ALGO, maximum: MAX_TIER_AMOUNT_ALGO }),
    label: Type.String({ minLength: 1, maxLength: MAX_METADATA_TIER_LABEL, pattern: '\\S', format: 'single-line-text' }),
    description: Type.Optional(Type.String({ maxLength: MAX_METADATA_TIER_DESCRIPTION, format: 'multiline-text' })),
  },
  { additionalProperties: false },
)

const MetadataFaqSchema = Type.Object(
  {
    question: Type.String({ minLength: 1, maxLength: MAX_METADATA_FAQ_QUESTION, pattern: '\\S', format: 'single-line-text' }),
    answer: Type.String({ minLength: 1, maxLength: MAX_METADATA_FAQ_ANSWER, pattern: '\\S', format: 'multiline-text' }),
  },
  { additionalProperties: false },
)

const MetadataLinkSchema = Type.Object(
  {
    label: Type.String({ minLength: 1, maxLength: MAX_METADATA_LINK_LABEL, pattern: '\\S', format: 'single-line-text' }),
    url: Type.String({ minLength: 1, maxLength: MAX_METADATA_LINK_URL, format: 'https-url' }),
  },
  { additionalProperties: false },
)

const MetadataBodySchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: MAX_TITLE_BYTES, format: 'campaign-title' }),
    description: Type.Optional(Type.String({ maxLength: MAX_METADATA_DESCRIPTION, format: 'multiline-text' })),
    image: Type.Optional(Type.String({ maxLength: MAX_METADATA_IMAGE, format: 'ipfs-image-or-empty' })),
    category: Type.Optional(Type.String({ maxLength: MAX_METADATA_CATEGORY, format: 'single-line-text' })),
    tiers: Type.Optional(Type.Array(MetadataTierSchema, { maxItems: MAX_METADATA_TIERS })),
    faq: Type.Optional(Type.Array(MetadataFaqSchema, { maxItems: MAX_METADATA_FAQ })),
    links: Type.Optional(Type.Array(MetadataLinkSchema, { maxItems: MAX_METADATA_LINKS })),
  },
  { additionalProperties: false },
)

const CidResponseSchema = Type.Object({ cid: Type.String() }, { additionalProperties: false })
const UploadImageQuerySchema = Type.Object(
  {
    filename: Type.Optional(Type.String()),
    kind: Type.Optional(Type.Union([Type.Literal('cover'), Type.Literal('avatar')])),
  },
  { additionalProperties: false },
)
const ErrorResponseSchema = Type.Object({ error: Type.String() }, { additionalProperties: false })
const NoContentSchema = Type.Null()
const HealthOkSchema = Type.Object({ status: Type.Literal('ok') }, { additionalProperties: false })
const HealthUnavailableSchema = Type.Object({ status: Type.Literal('unavailable') }, { additionalProperties: false })

type ProfileInput = Static<typeof ProfileBodySchema>
type SettingsInput = Static<typeof SettingsBodySchema>
type MetadataInput = Static<typeof MetadataBodySchema>
type ReportInput = Static<typeof ReportBodySchema>

export {
  AddressResponseSchema,
  addSchemaFormats,
  BatchProfileQuerySchema,
  ChallengeBodySchema,
  ChallengeResponseSchema,
  CidResponseSchema,
  ErrorResponseSchema,
  HealthOkSchema,
  HealthUnavailableSchema,
  isMultilineText,
  isSingleLineText,
  LogoutResponseSchema,
  MAX_METADATA_CATEGORY,
  MAX_METADATA_DESCRIPTION,
  MetadataBodySchema,
  ModerationResponseSchema,
  NoContentSchema,
  PrivateProfileResponseSchema,
  ProfileBodySchema,
  ProfileQuerySchema,
  PublicProfileResponseSchema,
  PublicProfilesResponseSchema,
  ReportBodySchema,
  ReportResponseSchema,
  SettingsBodySchema,
  SettingsResponseSchema,
  UploadImageQuerySchema,
  VerifyBodySchema,
  VerifyTxnBodySchema,
}
export type { MetadataInput, ProfileInput, ReportInput, SettingsInput }
