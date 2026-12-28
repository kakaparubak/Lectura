export async function signedOutMode(hasGoogleSession?: () => Promise<boolean>): Promise<'legacy' | 'signed-out'> {
  return (await hasGoogleSession?.()) ? 'legacy' : 'signed-out';
}
