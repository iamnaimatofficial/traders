const { whatsapp } = await import('./server/src/modules/whatsapp/connection.ts');
await whatsapp.start();
console.log('STATUS', JSON.stringify(whatsapp.getStatus()));
await whatsapp.stop();
process.exit(0);
