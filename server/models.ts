import { DataTypes, Sequelize } from 'sequelize'

export const sequelize = new Sequelize({
  dialect: 'sqlite',
  storage: process.env.DATABASE_PATH ?? '../data/database.sqlite',
  logging: false,
})

export const Question = sequelize.define('Question', {
  text: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  choices: {
    type: DataTypes.JSON,
    allowNull: false,
  },
})

export const Room = sequelize.define('Room', {
  code: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
  },
  hostParticipantId: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  status: {
    type: DataTypes.STRING,
    allowNull: false,
    defaultValue: 'lobby',
  },
  phase: {
    type: DataTypes.STRING,
    allowNull: false,
    defaultValue: 'lobby',
  },
  currentIndex: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0,
  },
})

export const Participant = sequelize.define('Participant', {
  participantId: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  roomCode: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  name: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  isHost: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  },
})

export const Answer = sequelize.define('Answer', {
  participantId: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  roomCode: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  questionId: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  choice: {
    type: DataTypes.STRING,
    allowNull: false,
  },
})

export const Guess = sequelize.define('Guess', {
  participantId: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  roomCode: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  questionId: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  choice: {
    type: DataTypes.STRING,
    allowNull: false,
  },
})
