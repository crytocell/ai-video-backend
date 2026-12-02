
# Flow AI Studio — Airtable Database Schema

Airtable is used for application records and metadata.
Large video, audio and image files must be stored separately.

## 1. Users

- Name — Single line text
- Email — Email
- PasswordHash — Single line text
- Role — Single line text
- Status — Single line text
- Credits — Number
- CreatedAt — Date with time
- LastLoginAt — Date with time

## 2. Projects

- UserId — Single line text
- Name — Single line text
- Description — Long text
- Status — Single line text
- AspectRatio — Single line text
- CreatedAt — Date with time
- UpdatedAt — Date with time

## 3. Characters

- UserId — Single line text
- ProjectId — Single line text
- Name — Single line text
- Description — Long text
- Appearance — Long text
- VoiceId — Single line text
- ReferenceImageKey — Single line text
- CreatedAt — Date with time

## 4. CharacterVoices

- UserId — Single line text
- CharacterId — Single line text
- Provider — Single line text
- VoiceModel — Single line text
- Accent — Single line text
- VoiceSettings — Long text
- CreatedAt — Date with time

## 5. Scenes

- UserId — Single line text
- ProjectId — Single line text
- CharacterIds — Long text
- SceneNumber — Number
- Description — Long text
- Prompt — Long text
- Duration — Number
- Status — Single line text
- VideoAssetId — Single line text
- CreatedAt — Date with time

## 6. GenerationJobs

- UserId — Single line text
- ProjectId — Single line text
- SceneId — Single line text
- Provider — Single line text
- ProviderTaskId — Single line text
- Prompt — Long text
- Model — Single line text
- Duration — Number
- AspectRatio — Single line text
- Status — Single line text
- Progress — Number
- Error — Long text
- WorkerStartedAt — Date with time
- WorkerAttempts — Number
- CreatedAt — Date with time
- CompletedAt — Date with time
- VideoUrl — URL
- StorageKey — Single line text
-JobType Single line text
-InputPayload Long text
-OutputPayload Long text
-IdempotencyKey Single line text

## 7. GeneratedAssets

- UserId — Single line text
- ProjectId — Single line text
- JobId — Single line text
- SceneId — Single line text
- Type — Single line text
- FileUrl — URL
- StorageKey — Single line text
- ContentType — Single line text
- FileSize — Number
- Provider — Single line text
- CreatedAt — Date with time

## 8. ProviderConfigs

- ProviderId — Single line text
- ProviderName — Single line text
- ProviderType — Single line text
- Enabled — Checkbox
- Priority — Number
- Endpoint — URL
- LastCheckedAt — Date with time
- Status — Single line text

## 9. CreditTransactions

- UserId — Single line text
- Type — Single line text
- Amount — Number
- BalanceAfter — Number
- Description — Long text
- ReferenceId — Single line text
- CreatedAt — Date with time

## 10. Subscriptions

- UserId — Single line text
- Plan — Single line text
- Status — Single line text
- StartedAt — Date with time
- ExpiresAt — Date with time

## 11. WebhookEvents

- Provider — Single line text
- EventId — Single line text
- EventType — Single line text
- Payload — Long text
- Processed — Checkbox
- CreatedAt — Date with time

## Security notes

- Never store plaintext passwords.
- Never expose API keys or provider tokens to the frontend.
- Verify user ownership before accessing projects and assets.
- Never trust credit balances supplied by the browser.
- Store media files outside Airtable.
