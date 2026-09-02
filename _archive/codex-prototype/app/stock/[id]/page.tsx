import { StockHistory } from '@/components/stock-history';
export default async function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return <StockHistory id={id}/>; }
