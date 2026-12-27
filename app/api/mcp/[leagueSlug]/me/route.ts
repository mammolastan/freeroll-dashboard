import { mcpRoute } from '@/lib/mcp/endpoint';

export const dynamic = 'force-dynamic';

const handle = mcpRoute('player');
export { handle as GET, handle as POST, handle as DELETE };
