FROM node:22-alpine

WORKDIR /app
COPY package.json package-lock.json* ./
COPY frontend/package.json ./frontend/
RUN npm ci --silent || npm install --silent

COPY . .
RUN npm run build:frontend

EXPOSE 3000
CMD ["npm", "run", "start"]
