import 'dotenv/config';
import app from './src/app.js';

const port = Number(process.env.PORT || 4000);

app.listen(port, () => {
  console.log(`KUFIX backend listening on http://localhost:${port}`);
  console.log(`Swagger docs: http://localhost:${port}/api/docs`);
});
