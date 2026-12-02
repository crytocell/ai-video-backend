Flow AI Studio — Airtable Database Schema

This document defines the Airtable tables and fields used by the Flow AI Studio backend.

Important: Table names and field names must match exactly. The backend uses Airtable record IDs for relationships such as ProjectId, SceneId, and UserId; these are stored as single-line text fields, not Airtable linked-record fields.

1. Users

Field	Airtable type	Purpose
Name	Single line text	User’s display name
Email	Email	Login email; keep unique in application logic
PasswordHash	Single line text	Hashed password only
Role	Single line text	user or admin
Status	Single line text	Active, Suspended, or Disabled
Credits	Number	Available generation credits
CreatedAt	Date/time	Registration date
LastLoginAt	Date/time	Most recent login

2. Projects

Field	Airtable type	Purpose
Name	Single line text	Project name
UserId	Single line text	Owner’s Airtable user record ID
Description	Long text	Project description
Status	Single line text	Draft, Processing, Completed, or Failed
AspectRatio	Single line text	16:9, 9:16, or 1:1
VisualStyle	Single line text	Project-wide visual style
ScriptJson	Long text	Generated screenplay JSON
StoryboardJson	Long text	Generated storyboard JSON
TotalDuration	Number	Planned total duration in seconds
CreatedAt	Date/time	Creation date
UpdatedAt	Date/time	Last update

3. Characters

Field	Airtable type	Purpose
Name	Single line text	Character name
UserId	Single line text	Owner’s user record ID
ProjectId	Single line text	Parent project record ID
Description	Long text	Character background
Appearance	Long text	Physical appearance and identifying details
Clothing	Long text	Clothing description
Hairstyle	Long text	Hair description
FacialFeatures	Long text	Facial details
VoiceId	Single line text	Selected voice identifier
ReferenceImageKey	Single line text	Netlify Blobs storage key
CreatedAt	Date/time	Creation date

4. CharacterVoices

Field	Airtable type	Purpose
Name	Single line text	Voice profile name
UserId	Single line text	Owner’s user record ID
CharacterId	Single line text	Character record ID
Provider	Single line text	Voice provider
VoiceModel	Single line text	Model identifier
Accent	Single line text	American, British, Nigerian, or Neutral
Language	Single line text	Voice language
VoiceSettings	Long text	JSON settings such as speed and pitch
CreatedAt	Date/time	Creation date

5. Scenes

Field	Airtable type	Purpose
Name	Single line text	Optional scene label
UserId	Single line text	Owner’s user record ID
ProjectId	Single line text	Parent project record ID
CharacterIds	Long text	JSON array of character record IDs
SceneNumber	Number	Scene order
Description	Long text	What happens in the scene
Prompt	Long text	Video generation prompt
Duration	Number	Scene duration in seconds
Status	Single line text	Draft, Queued, Processing, Completed, or Failed
VideoAssetId	Single line text	Generated asset record ID
CreatedAt	Date/time	Creation date

6. GenerationJobs

This is the main generation queue table. Every script, video, voice, lip-sync, and rendering task is recorded here.

Field	Airtable type	Purpose
Name	Single line text	Job label
UserId	Single line text	Owner’s user record ID
ProjectId	Single line text	Parent project record ID
SceneId	Single line text	Related scene record ID
JobType	Single line text	script, video, voice, lipsync, or render
Provider	Single line text	Selected provider
ProviderTaskId	Single line text	External worker task ID
Prompt	Long text	Generation prompt
Model	Single line text	Model identifier
Duration	Number	Requested duration in seconds
AspectRatio	Single line text	Requested aspect ratio
Status	Single line text	Queued, Processing, Completed, Failed, or Cancelled
Progress	Number	Progress percentage from 0 to 100
Error	Long text	Failure details
WorkerStartedAt	Date/time	When a worker started processing
WorkerHeartbeatAt	Date/time	Most recent worker heartbeat
WorkerAttempts	Number	Number of processing attempts
InputPayload	Long text	JSON input data
OutputPayload	Long text	JSON result data
IdempotencyKey	Single line text	Prevents duplicate job submissions
StorageKey	Single line text	Generated file storage key
VideoUrl	URL	Public or signed video URL, if available
CreatedAt	Date/time	Job creation time
CompletedAt	Date/time	Completion time

7. GeneratedAssets

Field	Airtable type	Purpose
Name	Single line text	Asset filename or label
UserId	Single line text	Owner’s user record ID
ProjectId	Single line text	Parent project record ID
JobId	Single line text	Generation job record ID
SceneId	Single line text	Related scene record ID
Type	Single line text	video, image, audio, thumbnail, or export
FileUrl	URL	Accessible file URL, if available
StorageKey	Single line text	Netlify Blobs storage key
ContentType	Single line text	MIME type
FileSize	Number	File size in bytes
Duration	Number	Media duration in seconds, where applicable
Provider	Single line text	Provider that generated the asset
CreatedAt	Date/time	Asset creation time

8. ProviderConfigs

Field	Airtable type	Purpose
ProviderId	Single line text	Internal provider identifier
ProviderName	Single line text	Display name
ProviderType	Single line text	video, voice, text, lipsync, or render
Enabled	Checkbox	Whether the provider is enabled
Priority	Number	Provider selection priority
Endpoint	URL	Provider endpoint
LastCheckedAt	Date/time	Last health check
Status	Single line text	Provider health status

Do not store provider secrets or private API tokens in Airtable.

9. CreditTransactions

Field	Airtable type	Purpose
Name	Single line text	Transaction description
UserId	Single line text	User record ID
Type	Single line text	credit, debit, refund, or adjustment
Amount	Number	Transaction amount
BalanceAfter	Number	User balance after transaction
Description	Long text	Explanation
ReferenceId	Single line text	Related job or transaction ID
CreatedAt	Date/time	Transaction date

10. Subscriptions

Field	Airtable type	Purpose
Name	Single line text	Subscription label
UserId	Single line text	User record ID
Plan	Single line text	Subscription plan
Status	Single line text	Active, Expired, or Cancelled
StartedAt	Date/time	Start date
ExpiresAt	Date/time	Expiry date

11. WebhookEvents

Field	Airtable type	Purpose
Name	Single line text	Event label
Provider	Single line text	Event source
EventId	Single line text	Provider event ID
EventType	Single line text	Event type
Payload	Long text	Original JSON payload
Processed	Checkbox	Whether event was processed
CreatedAt	Date/time	Event received time

⸻

Database setup rules

1. Create the tables using the exact names shown above.
2. Use the first column as the primary field. The suggested primary field is Name in tables where it appears. For tables without a Name field, use a single-line text primary field called Name and include it in the table.
3. Keep record IDs in the text relationship fields. The application uses these IDs to look up related records.
4. Never store plain-text passwords, API tokens, or worker secrets.
5. Enforce unique user emails and idempotency keys in backend application logic; Airtable does not provide a database-style unique constraint.
6. Airtable is the application database, not the media file store. Store media in object storage and save its storage key and metadata here.
7. Do not enable generation workers until the queue, worker locking, and recovery logic have been reviewed.

Schema status: Prepared for later Airtable setup. No Airtable tables have been created by this document.