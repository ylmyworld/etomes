import { useLocation, useSearchParams } from 'react-router-dom';
import { Workspace } from '@/components/etomes/Workspace';

export default function Index() {
  const [params] = useSearchParams();
  const location = useLocation();
  return <Workspace key={location.key} initialPrompt={params.get('prompt') ?? ''} />;
}
