# Inverter Dashboard

A web-based dashboard for viewing and analysing historical solar inverter sensor data.

The dashboard allows users to select an inverter, sensor, date range, and chart interval to explore historical readings such as **voltage, current, power, and power-status data**.

## Tech Stack

- **Frontend:** React + Vite
- **Backend:** Node.js + Express
- **Database:** MongoDB
- **Charts:** C3.js
- **Package Manager:** npm

## Features

- View historical inverter sensor data
- Select a specific inverter
- Select individual sensors
- Filter data by date range
- Configure chart intervals
- Analyse voltage, current, power, and power-status readings
- Store and retrieve sensor data using MongoDB
- Import sensor data into the database
- Run the frontend and backend independently during development

## Getting Started

### Prerequisites

Make sure the following are installed:

- Node.js
- npm
- MongoDB

### 1. Install Dependencies

From the project root directory, run:

```bash
npm install
```

### 2. Configure MongoDB

Create a `.env` file in the project root:

```env
MONGODB_URI=mongodb://127.0.0.1:27017
MONGODB_DB=devicePulse
MONGODB_COLLECTION=sensor
PORT=4000
```

Update the MongoDB configuration if your MongoDB instance uses a different host, port, database, or collection.

### 3. Start the Application

The application consists of a **Vite development server** and an **Express API server**.

Open **two separate terminals** in the project root directory.

#### Terminal 1 — Start the Express API

```bash
npm run server
```

The API runs on:

```text
http://localhost:4000
```

#### Terminal 2 — Start the Vite Development Server

```bash
npm run dev
```

Vite will display the local development URL in the terminal. It is usually:

```text
http://localhost:5173
```

Open the displayed URL in your browser.

## Available Scripts

| Command | Description |
|---|---|
| `npm run dev` | Starts the Vite development server |
| `npm run server` | Starts the Express API server on port 4000 |
| `npm run build` | Creates a production build |
| `npm run preview` | Previews the production build locally |
| `npm run lint` | Runs ESLint to check the codebase |
| `npm run import:sensors` | Imports supplied sensor data into MongoDB |

## Project Structure

```text
inverter_dashboard/
├── src/                    # React frontend source code
├── server/                 # Express API/backend
├── public/                 # Static frontend assets
├── .env                    # Local environment configuration
├── package.json            # Project dependencies and scripts
├── vite.config.*           # Vite configuration
└── README.md               # Project documentation
```

> The exact directory structure may vary depending on the current project implementation.

## Development Workflow

A typical local development workflow is:

```bash
# Install dependencies
npm install

# Start the API
npm run server

# In another terminal, start the frontend
npm run dev
```

Then open the Vite URL displayed in the terminal.

## Production Build

To create a production build:

```bash
npm run build
```

To preview the production build locally:

```bash
npm run preview
```

## Data Import

To import the supplied sensor data into MongoDB:

```bash
npm run import:sensors
```

Make sure MongoDB is running and the `.env` configuration is correct before running the import command.

## Linting

Run ESLint with:

```bash
npm run lint
```

Resolve any reported linting issues before committing changes.

## Notes

- Keep the `.env` file local and do not commit sensitive credentials to the repository.
- Ensure MongoDB is running before starting the API or importing sensor data.
- The frontend and Express API should be running simultaneously during development.
- The Vite development server is normally available on port `5173`, while the Express API uses port `4000`.
