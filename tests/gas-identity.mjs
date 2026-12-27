// Профиль берётся из серверного токена, как в Apps Script.
export function googleIdentity(getEmail = () => 'anna@example.com') {
  const profiles = {
    'anna@example.com': { sub: '101', name: 'Анна' },
    'boris@example.com': { sub: '102', name: 'Борис' }
  };
  return {
    Session: { getActiveUser: () => ({ getEmail }), getTemporaryActiveUserKey: () => 'test_user' },
    getIdentityToken() {
      const email = getEmail();
      if (!email) return null;
      const profile = profiles[email] || { sub: '103', name: 'Участник' };
      const claims = { ...profile, email, email_verified: true };
      return 'mock.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.mock';
    },
    Utilities: {
      base64Decode: text => Buffer.from(text, 'base64'),
      newBlob: bytes => ({ getDataAsString: () => bytes.toString('utf8') })
    }
  };
}
