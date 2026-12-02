
# FLOW AI STUDIO — AIRTABLE DATABASE SCHEMA

Version: 1.0
Database: Airtable
Platform: Flow AI Studio

## IMPORTANT

Flow AI Studio is free to use.

Create the following nine tables.

---

# 1. Users

Table name: `Users`

| Field | Airtable type | Notes |
|---|---|---|
| Name | Single line text | Primary field |
| Email | Email | User email |
| PasswordHash | Single line text | Hashed password only |
| Role | Single line text | user or admin |
| Status | Single line text | Active or Disabled |
| CreatedAt | Date with time | Registration date |
| LastLoginAt | Date with time | Last login |

Email should be unique. Enforce this in the application.

---

# 2. Projects

Table name: `Projects`

| Field | Airtable type | Notes |
|---|---|---|
| Name | Single line text | Primary field |
| UserId | Single line text | Owner's Airtable record ID |
| Title | Single line text | Project title |
| Description | Long text | Project description |
| Status | Single line text | Draft, Processing, Completed, Failed |
| CreatedAt | Date with time | Creation date |
| UpdatedAt | Date with time | Last update |

---

# 3. Characters

Table name: `Characters`

| Field | Airtable type | Notes |
|---|---|---|
| Name | Single line text | Primary field |
| UserId | Single line text | Owner |
| ProjectId | Single line text | Associated project |
| Appearance | Long text | Character appearance description |
| Gender | Single line text | Character voice preference |
| ReferenceImageKey | Single line text | Stored reference image key |
| VoiceId | Single line text | Associated voice profile ID |
| CreatedAt | Date with time | Creation date |

---

# 4. CharacterVoices

Table name: `CharacterVoices`

| Field | Airtable type | Notes |
|---|---|---|
| Name | Single line text | Primary field |
| UserId | Single line text | Owner |
| CharacterId | Single line text | Character record ID |
| Provider | Single line text | Voice provider |
| VoiceModel | Single line text | Voice model |
| VoiceId | Single line text | Provider voice identifier |
| Accent | Single line text | American or British |
| Gender | Single line text | Male or Female |
| Age | Single line text | Preferred voice age |
| Emotion | Single line text | Voice emotion |
| Language | Single line text | English |
| VoiceSettings | Long text | JSON voice settings |
| CreatedAt | Date with time | Creation date |

Supported accent values:
- American
- British

Do not add Nigerian or Neutral accent options.

---

# 5. Scenes

Table name: `Scenes`

| Field | Airtable type | Notes |
|---|---|---|
| Name | Single line text | Primary field |
| UserId | Single line text | Owner |
| ProjectId | Single line text | Associated project |
| SceneNumber | Number | Scene order |
| Description | Long text | Scene description |
| Prompt | Long text | Video generation prompt |
| Duration | Number | Scene duration in seconds |
| Status | Single line text | Draft, Queued, Processing, Completed, Failed |
| VideoAssetId | Single line text | Generated video asset ID |
| CreatedAt | Date with time | Creation date |

---

# 6. GenerationJobs

Table name: `GenerationJobs`

This table controls video generation, voice generation, lip-sync, scripts, and rendering.

| Field | Airtable type | Notes |
|---|---|---|
| Name | Single line text | Primary field |
| UserId | Single line text | Job owner |
| ProjectId | Single line text | Associated project |
| SceneId | Single line text | Associated scene |
| JobType | Single line text | video, voice, lipsync, render, script |
| Provider | Single line text | Processing provider |
| ProviderTaskId | Single line text | External provider task ID |
| Model | Single line text | Selected model |
| Prompt | Long text | Generation prompt |
| Duration | Number | Requested duration |
| AspectRatio | Single line text | Video aspect ratio |
| Status | Single line text | Queued, Processing, Completed, Failed, Cancelled |
| Progress | Number | Processing percentage |
| WorkerAttempts | Number | Number of attempts |
| InputPayload | Long text | JSON input |
| OutputPayload | Long text | JSON output |
| Error | Long text | Error details |
| StorageKey | Single line text | Generated media storage key |
| VideoUrl | URL | Optional video URL |
| CreatedAt | Date with time | Job creation |
| WorkerStartedAt | Date with time | Worker start |
| WorkerHeartbeatAt | Date with time | Last worker heartbeat |
| CompletedAt | Date with time | Completion time |
| IdempotencyKey | Single line text | Prevents duplicate job submissions |

Important:
- Progress should be a number between 0 and 100.
- InputPayload and OutputPayload contain JSON strings.
- WorkerHeartbeatAt is required by the render scheduler.
- WorkerAttempts should default to 0.
- Do not use Airtable linked-record fields for IDs unless the application is updated to support them.

---

# 7. GeneratedAssets

Table name: `GeneratedAssets`

Stores generated and uploaded images, videos, audio, and other media references.

| Field | Airtable type | Notes |
|---|---|---|
| Name | Single line text | Primary field |
| UserId | Single line text | Owner |
| ProjectId | Single line text | Associated project |
| JobId | Single line text | Generation job ID |
| SceneId | Single line text | Associated scene |
| CharacterId | Single line text | Associated character |
| Type | Single line text | image, video, audio, character, thumbnail, export |
| FileUrl | URL | Optional public file URL |
| StorageKey | Single line text | Storage location |
| ContentType | Single line text | MIME type |
| FileSize | Number | Size in bytes |
| Duration | Number | Duration in seconds |
| Provider | Single line text | Generation provider |
| CreatedAt | Date with time | Creation date |

StorageKey is the important field when media is stored privately.

---

# 8. ProviderConfigs

Table name: `ProviderConfigs`

Stores configuration information for generation providers.

| Field | Airtable type | Notes |
|---|---|---|
| Name | Single line text | Primary field |
| Provider | Single line text | Provider name |
| ProviderType | Single line text | video, voice, text, lipsync, render |
| Enabled | Checkbox | Whether provider is enabled |
| Priority | Number | Provider selection priority |
| Model | Single line text | Default model |
| Endpoint | URL | Provider endpoint |
| Configuration | Long text | Non-secret JSON configuration |
| CreatedAt | Date with time | Creation date |
| UpdatedAt | Date with time | Last update |

Never store API secrets or worker passwords in this table.

Keep secrets in environment variables.

---

# 9. WebhookEvents

Table name: `WebhookEvents`

Tracks external provider callbacks and webhook processing.

| Field | Airtable type | Notes |
|---|---|---|
| Name | Single line text | Primary field |
| Provider | Single line text | Provider name |
| EventId | Single line text | External event identifier |
| EventType | Single line text | Event type |
| JobId | Single line text | Associated job |
| ProviderTaskId | Single line text | External task ID |
| Payload | Long text | Webhook JSON |
| Status | Single line text | Received, Processed, Failed |
| Error | Long text | Processing error |
| ReceivedAt | Date with time | Receipt time |
| ProcessedAt | Date with time | Processing time |

---

# FINAL TABLE CHECKLIST

Create exactly these nine tables:

1. Users
2. Projects
3. Characters
4. CharacterVoices
5. Scenes
6. GenerationJobs
7. GeneratedAssets
8. ProviderConfigs
9. WebhookEvents

## Important implementation notes

- Use the exact table and field names above.
- Use Single line text for record IDs such as UserId, ProjectId, SceneId, and JobId.
- Use Date with time for timestamps.
- Use Long text for JSON payloads and descriptions.
- Use Number for durations, file sizes, progress, and attempts.
- Keep passwords hashed.
- Keep provider secrets outside Airtable.
- Do not create credit, subscription, payment, billing, or wallet functionality.

This schema is the database specification. The application code must still be checked against it before creating the Airtable tables.
