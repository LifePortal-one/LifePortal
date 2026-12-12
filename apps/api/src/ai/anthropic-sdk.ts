import type Anthropic from '@anthropic-ai/sdk';

/** LP-379: the SDK is read the first time somebody asks the AI, not at every start of the server. */
export const anthropicSdk = (): typeof Anthropic => require('@anthropic-ai/sdk').default;
