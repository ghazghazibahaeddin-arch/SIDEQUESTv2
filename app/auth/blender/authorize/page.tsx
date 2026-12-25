import BlenderAuthorizeClient from '@/src/components/BlenderAuthorizeClient';

export const dynamic = 'force-dynamic';

export default async function BlenderAuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const str = (key: string, fallback = '') => {
    const val = sp[key];
    return typeof val === 'string' ? val : fallback;
  };

  return (
    <BlenderAuthorizeClient
      clientId={str('client_id', 'sidequest-blender')}
      redirectUri={str('redirect_uri')}
      codeChallenge={str('code_challenge')}
      codeChallengeMethod={str('code_challenge_method', 'S256')}
      state={str('state')}
      scope={str('scope', 'projects:read assets:write qa:write')}
    />
  );
}
