Flow AI Studio — Airtable Database Schema

Project: Flow AI Studio
Database: Airtable
Architecture: Free-only AI video generation
Total tables: 9

Important rules

* No credits, subscriptions, billing, payments or wallet system.
* All user and project IDs are stored as single-line text.
* Use the exact field names below because the backend references them.
* Each table has a primary field named Name.
* Store JSON data in Long text fields.

⸻

1. Users

Field	Airtable type
Name	Single line text (Primary)
Email	Email
PasswordHash	Single line text
Role	Single line text
Status	Single line text
CreatedAt	Date with time
LastLoginAt	Date with time

Suggested defaults:

* Role: user
* Status: Active

2. Projects

Field	Airtable type
Name	Single line text (Primary)
UserId	Single line text
Title	Single line text
Description	Long text
AspectRatio	Single line text
Status	Single line text
CreatedAt	Date with time
UpdatedAt	Date with time

Supported aspect ratios:

* 16:9
* 9:16
* 1:1

3. Characters

Field	Airtable type
Name	Single line text (Primary)
UserId	Single line text
ProjectId	Single line text
Appearance	Long text
Gender	Single line text
ReferenceImageKey	Single line text
VoiceId	Single line text
CreatedAt	Date with time

4. CharacterVoices

Field	Airtable type
Name	Single line text (Primary)
UserId	Single line text
CharacterId	Single line text
Provider	Single line text
VoiceModel	Single line text
VoiceId	Single line text
Accent	Single line text
Gender	Single line text
Age	Single line text
Emotion	Single line text
Language	Single line text
VoiceSettings	Long text
CreatedAt	Date with time

Voice configuration:

* Language: English
* Accents: American, British
* Gender: Male or Female, where supported
* Age and emotion: only where supported by the selected voice model
* Speed, pitch and volume: stored in VoiceSettings

5. Scenes

Field	Airtable type
Name	Single line text (Primary)
UserId	Single line text
ProjectId	Single line text
SceneNumber	Number
Description	Long text
Prompt	Long text
Duration	Number
Status	Single line text
VideoAssetId	Single line text
CreatedAt	Date with time

Limits:

* Maximum scene duration: 8.5 seconds
* Maximum assembled video duration: 30 seconds

6. GenerationJobs

Field	Airtable type
Name	Single line text (Primary)
UserId	Single line text
ProjectId	Single line text
SceneId	Single line text
JobType	Single line text
Provider	Single line text
ProviderTaskId	Single line text
Model	Single line text
Prompt	Long text
Duration	Number
AspectRatio	Single line text
Status	Single line text
Progress	Number
WorkerAttempts	Number
InputPayload	Long text
OutputPayload	Long text
Error	Long text
StorageKey	Single line text
VideoUrl	URL
CreatedAt	Date with time
WorkerStartedAt	Date with time
WorkerHeartbeatAt	Date with time
CompletedAt	Date with time
IdempotencyKey	Single line text

Supported JobType values:

* video
* voice
* lipsync
* render
* script

Supported Status values:

* Queued
* Processing
* Completed
* Failed
* Cancelled

Maximum worker attempts: 3.

7. GeneratedAssets

Field	Airtable type
Name	Single line text (Primary)
UserId	Single line text
ProjectId	Single line text
JobId	Single line text
SceneId	Single line text
CharacterId	Single line text
Type	Single line text
FileUrl	URL
StorageKey	Single line text
ContentType	Single line text
FileSize	Number
Duration	Number
Provider	Single line text
CreatedAt	Date with time

8. ProviderConfigs

Field	Airtable type
Name	Single line text (Primary)
Provider	Single line text
ProviderType	Single line text
Enabled	Checkbox
Priority	Number
Model	Single line text
Endpoint	URL
Configuration	Long text
CreatedAt	Date with time
UpdatedAt	Date with time

Never store private API tokens or worker secrets in publicly readable configuration records.

9. WebhookEvents

Field	Airtable type
Name	Single line text (Primary)
Provider	Single line text
EventId	Single line text
EventType	Single line text
JobId	Single line text
ProviderTaskId	Single line text
Payload	Long text
Status	Single line text
Error	Long text
ReceivedAt	Date with time
ProcessedAt	Date with time

⸻

Final database rules

1. Create all nine tables with the exact names.
2. Create the fields with the exact spelling and capitalization.
3. Do not create linked-record fields unless a later code revision explicitly requires them.
4. Do not create payment, subscription, credit or wallet tables.
5. Keep Airtable API credentials in Netlify environment variables, never in frontend code.
6. Use Netlify Blobs for media files; Airtable stores their metadata and storage keys.

Important: This is the intended schema based on the files we’ve recovered. Before deployment, we still need to compare every controller’s actual Airtable field usage against it and correct any remaining mismatches.