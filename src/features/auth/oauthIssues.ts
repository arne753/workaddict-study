import { isStorageError } from '../../storage/errors'

const HELPER_REASONS = [
  'access_denied',
  'bad_code_challenge_verifier',
  'bad_verification_code',
  'incorrect_client_credentials',
  'redirect_uri_mismatch',
  'unverified_user_email',
  'invalid_request',
  'not_configured',
  'github_exchange_rejected',
  'github_http_error',
  'github_invalid_response',
  'github_transport_error',
  'github_unavailable',
  'github_unexpected_redirect',
] as const

const OTHER_REASONS = [
  'oauth_attempt_missing',
  'oauth_authorization_failed',
  'oauth_callback_mismatch',
  'oauth_code_missing',
  'oauth_start_failed',
  'oauth_state_mismatch',
  'login_helper_unreachable',
  'login_helper_invalid_response',
  'login_helper_rejected',
  'github_identity_failed',
  'github_repositories_denied',
  'github_repositories_failed',
  'github_token_rejected',
  'github_api_rate_limited',
] as const

export type OAuthIssue = (typeof HELPER_REASONS)[number] | (typeof OTHER_REASONS)[number]

export function helperIssue(value: unknown): OAuthIssue {
  return HELPER_REASONS.find((reason) => reason === value) ?? 'login_helper_rejected'
}

export function parseOAuthIssue(value: unknown): OAuthIssue | undefined {
  return [...HELPER_REASONS, ...OTHER_REASONS].find((reason) => reason === value)
}

export function githubApiIssue(error: unknown, stage: 'identity' | 'repositories'): OAuthIssue {
  if (isStorageError(error, 'auth')) return 'github_token_rejected'
  if (isStorageError(error, 'rateLimit')) return 'github_api_rate_limited'
  if (stage === 'identity') return 'github_identity_failed'
  if (isStorageError(error, 'forbidden') || isStorageError(error, 'notFound')) {
    return 'github_repositories_denied'
  }
  return 'github_repositories_failed'
}

export function oauthAdvice(reason: OAuthIssue) {
  switch (reason) {
    case 'oauth_attempt_missing':
    case 'oauth_state_mismatch':
    case 'oauth_code_missing':
    case 'bad_code_challenge_verifier':
    case 'bad_verification_code':
    case 'github_token_rejected':
    case 'access_denied':
      return 'restart'
    case 'oauth_start_failed':
      return 'browser'
    case 'oauth_callback_mismatch':
    case 'redirect_uri_mismatch':
    case 'invalid_request':
      return 'callback'
    case 'incorrect_client_credentials':
    case 'not_configured':
    case 'oauth_authorization_failed':
      return 'appSettings'
    case 'unverified_user_email':
      return 'verifyEmail'
    case 'github_repositories_denied':
      return 'repositoryAccess'
    case 'github_api_rate_limited':
      return 'rateLimit'
    case 'github_identity_failed':
    case 'github_repositories_failed':
      return 'githubApi'
    default:
      return 'helper'
  }
}
