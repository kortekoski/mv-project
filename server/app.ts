import cors from 'cors'
import express, { type Express, type Request, type Response } from 'express'
import path from 'node:path'
import { createServer } from 'node:http'
import { Server } from 'socket.io'
import sampleQuestions from '../data/questions.json' with { type: 'json' }
import { Answer, Guess, Participant, Question, Room, sequelize } from './models.js'

const app: Express = express()
const httpServer = createServer(app)
const io = new Server(httpServer, { cors: { origin: '*' } })
const port = process.env.PORT || 3001

app.use(cors())
app.use(express.json())

await sequelize.sync()

if (await Question.count() === 0) {
  await Question.bulkCreate(sampleQuestions.map(question => ({ text: question.text, choices: question.choices })))
}

const roomTimers = new Map<string, ReturnType<typeof setTimeout>>()

const generateRoomCode = () => {
  const characters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let code = ''
  for (let index = 0; index < 6; index += 1) code += characters[Math.floor(Math.random() * characters.length)]
  return code
}

const isSQLiteUniqueConstraintError = (error: unknown) => (
  error instanceof Error
  && error.message.toLowerCase().includes('sqlite_constraint')
  && error.message.toLowerCase().includes('unique')
)

const getRoomState = async (code: string) => {
  const room = await Room.findOne({ where: { code } })
  if (!room) return null

  const participants = await Participant.findAll({
    where: { roomCode: code },
    attributes: ['participantId', 'name', 'isHost'],
  })

  return {
    code,
    status: room.get('status'),
    phase: room.get('phase'),
    currentIndex: room.get('currentIndex'),
    hostParticipantId: room.get('hostParticipantId'),
    participants: participants.map(participant => participant.toJSON()),
  }
}

const emitRoomState = async (code: string) => {
  const state = await getRoomState(code)
  if (state) io.to(code).emit('room-state', state)
}

const advanceRoom = async (code: string) => {
  const room = await Room.findOne({ where: { code } })
  if (!room) return

  const questionCount = await Question.count()
  const phase = room.get('phase') as 'answer' | 'guess' | 'results'
  const currentIndex = room.get('currentIndex') as number

  if (phase === 'answer') {
    if (currentIndex + 1 < questionCount) {
      await room.update({ currentIndex: currentIndex + 1 })
      scheduleRoomRound(code)
    } else {
      await room.update({ phase: 'guess', currentIndex: 0 })
      scheduleRoomRound(code)
    }
  } else if (phase === 'guess') {
    if (currentIndex + 1 < questionCount) {
      await room.update({ currentIndex: currentIndex + 1 })
      scheduleRoomRound(code)
    } else {
      await room.update({ status: 'finished', phase: 'results', currentIndex: 0 })
      await emitRoomState(code)
    }
  }
}

const scheduleRoomRound = (code: string) => {
  const existing = roomTimers.get(code)
  if (existing) clearTimeout(existing)

  const timer = setTimeout(() => { void advanceRoom(code) }, 10_000)
  roomTimers.set(code, timer)
  void emitRoomState(code)
}

io.on('connection', socket => {
  socket.on('join-room', (code: string) => {
    if (typeof code === 'string') socket.join(code.toUpperCase())
  })
})

app.post('/api/rooms', async (req: Request, res: Response) => {
  try {
    const { hostName, participantId } = req.body as { hostName?: string, participantId?: string }
    if (!hostName?.trim() || !participantId) {
      res.status(400).json({ error: 'hostName and participantId are required' })
      return
    }

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const code = generateRoomCode()

      try {
        await Room.create({ code, hostParticipantId: participantId, status: 'lobby', phase: 'lobby', currentIndex: 0 })
        await Participant.create({ participantId, roomCode: code, name: hostName.trim(), isHost: true })
        res.status(201).json({ code, participantId, isHost: true })
        return
      } catch (error) {
        if (isSQLiteUniqueConstraintError(error)) continue
        throw error
      }
    }

    res.status(500).json({ error: 'Could not allocate a unique room code' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Could not create room' })
  }
})

app.post('/api/rooms/:code/join', async (req: Request, res: Response) => {
  try {
    const code = getRouteCode(req)
    const { name, participantId } = req.body as { name?: string, participantId?: string }
    if (!name?.trim() || !participantId) {
      res.status(400).json({ error: 'name and participantId are required' })
      return
    }

    const room = await Room.findOne({ where: { code } })
    if (!room) {
      res.status(404).json({ error: 'Room not found' })
      return
    }

    const existing = await Participant.findOne({ where: { roomCode: code, participantId } })
    if (existing) await existing.update({ name: name.trim(), isHost: false })
    else await Participant.create({ participantId, roomCode: code, name: name.trim(), isHost: false })

    await emitRoomState(code)
    res.json({ code, participantId, isHost: false })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Could not join room' })
  }
})

app.get('/api/rooms/:code', async (req: Request, res: Response) => {
  const code = getRouteCode(req)
  const state = await getRoomState(code)
  if (!state) {
    res.status(404).json({ error: 'Room not found' })
    return
  }
  res.json(state)
})

app.post('/api/rooms/:code/start', async (req: Request, res: Response) => {
  try {
    const code = getRouteCode(req)
    const { participantId } = req.body as { participantId?: string }
    const room = await Room.findOne({ where: { code } })

    if (!room) {
      res.status(404).json({ error: 'Room not found' })
      return
    }
    if (room.get('hostParticipantId') !== participantId) {
      res.status(403).json({ error: 'Only the host can start the game' })
      return
    }

    await room.update({ status: 'playing', phase: 'answer', currentIndex: 0 })
    scheduleRoomRound(code)
    res.json(await getRoomState(code))
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Could not start room' })
  }
})

app.get('/api/questions', async (_req: Request, res: Response) => {
  const questions = await Question.findAll({ attributes: ['id', 'text', 'choices'], order: [['id', 'ASC']] })
  res.json(questions)
})

app.post('/api/rooms/:code/answers', async (req: Request, res: Response) => {
  try {
    const code = getRouteCode(req)
    const { participantId, questionId, choice } = req.body as { participantId?: string, questionId?: number, choice?: string }
    const room = await Room.findOne({ where: { code } })

    if (typeof questionId !== 'number') {
      res.status(400).json({ error: 'questionId is required' })
      return
    }

    if (!room || room.get('phase') !== 'answer') {
      res.status(409).json({ error: 'The room is not accepting answers' })
      return
    }

    const question = await Question.findByPk(questionId)
    const activeQuestions = await Question.findAll({ attributes: ['id'], order: [['id', 'ASC']] })
    const activeQuestionId = activeQuestions[room.get('currentIndex') as number]?.get('id')
    if (!question || questionId !== activeQuestionId) {
      res.status(400).json({ error: 'This is not the active question' })
      return
    }

    const choices = question.get('choices') as string[]
    if (!participantId || !choices.includes(choice ?? '')) {
      res.status(400).json({ error: 'Invalid participant or choice' })
      return
    }

    const existing = await Answer.findOne({ where: { roomCode: code, participantId, questionId } })
    const answer = existing
      ? await existing.update({ choice: choice! })
      : await Answer.create({ roomCode: code, participantId, questionId, choice })

    res.status(existing ? 200 : 201).json(answer)
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Could not register answer' })
  }
})

const getQuestionResults = async (roomCode: string, questionId: number) => {
  const question = await Question.findByPk(questionId)
  if (!question) return null

  const choices = question.get('choices') as string[]
  const answers = await Answer.findAll({ where: { roomCode, questionId } })
  const counts = Object.fromEntries(choices.map(choice => [choice, 0])) as Record<string, number>

  answers.forEach(answer => {
    const choice = answer.get('choice') as string
    if (choice in counts) counts[choice] = (counts[choice] ?? 0) + 1
  })

  const total = answers.length
  const percentages = Object.fromEntries(
    choices.map(choice => [choice, total === 0 ? 0 : Math.round(((counts[choice] ?? 0) / total) * 100)]),
  ) as Record<string, number>

  let mostPopularChoice = choices[0] ?? ''
  choices.forEach(choice => {
    if ((counts[choice] ?? 0) > (counts[mostPopularChoice] ?? 0)) mostPopularChoice = choice
  })

  return { choices, counts, percentages, total, mostPopularChoice }
}

app.post('/api/rooms/:code/guesses', async (req: Request, res: Response) => {
  try {
    const code = getRouteCode(req)
    const { participantId, questionId, choice } = req.body as { participantId?: string, questionId?: number, choice?: string }
    const room = await Room.findOne({ where: { code } })

    if (typeof questionId !== 'number') {
      res.status(400).json({ error: 'questionId is required' })
      return
    }

    if (!room || room.get('phase') !== 'guess') {
      res.status(409).json({ error: 'The room is not accepting guesses' })
      return
    }

    const question = await Question.findByPk(questionId)
    if (!question || questionId !== await Question.findOne({ where: {}, offset: room.get('currentIndex') as number }).then(value => value?.get('id') as number | undefined)) {
      res.status(400).json({ error: 'This is not the active question' })
      return
    }

    const results = await getQuestionResults(code, questionId)
    if (!participantId || !results?.choices.includes(choice ?? '')) {
      res.status(400).json({ error: 'Invalid participant or choice' })
      return
    }

    const existing = await Guess.findOne({ where: { roomCode: code, participantId, questionId } })
    const guess = existing
      ? await existing.update({ choice: choice! })
      : await Guess.create({ roomCode: code, participantId, questionId, choice })

    res.json({ guess, correct: choice === results.mostPopularChoice, mostPopularChoice: results.mostPopularChoice })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Could not register guess' })
  }
})

app.get('/api/rooms/:code/results/:participantId', async (req: Request, res: Response) => {
  try {
    const code = getRouteCode(req)
    const participantId = req.params.participantId
    const room = await Room.findOne({ where: { code } })
    if (!room) {
      res.status(404).json({ error: 'Room not found' })
      return
    }

    const questions = await Question.findAll({ order: [['id', 'ASC']] })
    let score = 0
    const rounds = []

    for (const questionRecord of questions) {
      const questionId = questionRecord.get('id') as number
      const [answer, guess, results] = await Promise.all([
        Answer.findOne({ where: { roomCode: code, participantId, questionId } }),
        Guess.findOne({ where: { roomCode: code, participantId, questionId } }),
        getQuestionResults(code, questionId),
      ])
      const guessChoice = guess ? guess.get('choice') as string : null
      const correct = guessChoice !== null && guessChoice === results?.mostPopularChoice
      if (correct) score += 1

      rounds.push({
        questionId,
        question: questionRecord.get('text'),
        choices: questionRecord.get('choices'),
        answer: answer ? answer.get('choice') : null,
        guess: guessChoice,
        correct,
        mostPopularChoice: results?.mostPopularChoice ?? null,
        percentages: results?.percentages ?? {},
        totalAnswers: results?.total ?? 0,
      })
    }

    res.json({ participantId, score, rounds })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Could not calculate room results' })
  }
})

const clientDist = path.resolve(process.cwd(), '../client/dist')
app.use(express.static(clientDist))
app.use((req: Request, res: Response, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api/') && !req.path.startsWith('/socket.io/')) {
    res.sendFile(path.join(clientDist, 'index.html'))
    return
  }
  next()
})

httpServer.listen(Number(port), '0.0.0.0', () => {
  console.log(`Room quiz API listening on port ${port}`)
})

const getRouteCode = (req: Request) => String(req.params.code ?? '').toUpperCase()
