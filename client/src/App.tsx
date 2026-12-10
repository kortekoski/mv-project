import { useEffect, useState } from 'react'
import { io } from 'socket.io-client'
import './App.css'

const API_URL = (import.meta.env.VITE_API_URL ?? 'http://localhost:3001').replace(/\/$/, '')

const getParticipantId = () => {
  const existing = localStorage.getItem('participantId')
  if (existing) return existing
  const created = crypto.randomUUID()
  localStorage.setItem('participantId', created)
  return created
}

interface QuestionData {
  id: number
  text: string
  choices: string[]
}

interface RoomParticipant {
  participantId: string
  name: string
  isHost: boolean
}

interface RoomState {
  code: string
  status: 'lobby' | 'playing' | 'finished'
  phase: 'lobby' | 'answer' | 'guess' | 'results'
  currentIndex: number
  hostParticipantId: string
  participants: RoomParticipant[]
}

interface RoundResult {
  questionId: number
  question: string
  choices: string[]
  answer: string | null
  guess: string | null
  correct: boolean
  mostPopularChoice: string | null
  percentages: Record<string, number>
  totalAnswers: number
}

interface ParticipantResults {
  participantId: string
  score: number
  rounds: RoundResult[]
}

const Question = ({ question, choice, onChoiceChange, disabled }: {
  question: QuestionData
  choice: string
  onChoiceChange: (choice: string) => void
  disabled: boolean
}) => (
  <>
    <h2>{question.text}</h2>
    <fieldset disabled={disabled}>
      {question.choices.map(option => (
        <div key={option}>
          <input
            type="radio"
            id={`${question.id}-${option}`}
            name="choice"
            value={option}
            checked={choice === option}
            onChange={() => onChoiceChange(option)}
          />
          <label htmlFor={`${question.id}-${option}`}>{option}</label>
        </div>
      ))}
    </fieldset>
  </>
)

const App = () => {
  const participantId = getParticipantId()
  const urlRoomCode = new URLSearchParams(window.location.search).get('room')?.toUpperCase() ?? ''

  const [mode, setMode] = useState<'join' | 'create'>('join')
  const [name, setName] = useState(() => localStorage.getItem('participantName') ?? '')
  const [roomCode, setRoomCode] = useState(urlRoomCode)
  const [room, setRoom] = useState<RoomState | null>(null)
  const [questions, setQuestions] = useState<QuestionData[]>([])
  const [choice, setChoice] = useState('')
  const [locked, setLocked] = useState(false)
  const [seconds, setSeconds] = useState(10)
  const [feedback, setFeedback] = useState('')
  const [results, setResults] = useState<ParticipantResults | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetch(`${API_URL}/api/questions`)
      .then(response => {
        if (!response.ok) throw new Error('Could not load questions')
        return response.json() as Promise<QuestionData[]>
      })
      .then(setQuestions)
      .catch(reason => setError(reason instanceof Error ? reason.message : 'Could not load questions'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    if (!room) return

    const socket = io(API_URL)
    socket.emit('join-room', room.code)
    socket.on('room-state', (state: RoomState) => {
      setRoom(state)
      setChoice(previousChoice => state.phase === 'lobby' ? previousChoice : '')
      setLocked(false)
      setFeedback('')
      setSeconds(10)
    })

    fetch(`${API_URL}/api/rooms/${room.code}`)
      .then(response => response.ok ? response.json() as Promise<RoomState> : null)
      .then(state => state && setRoom(state))

    return () => { socket.disconnect() }
  }, [room?.code])

  useEffect(() => {
    if (!room || room.phase !== 'answer' && room.phase !== 'guess') return

    setSeconds(10)
  }, [room?.phase, room?.currentIndex])

  useEffect(() => {
    if (!room || room.phase !== 'answer' && room.phase !== 'guess') return

    const timer = window.setInterval(() => {
      setSeconds(previous => Math.max(previous - 1, 0))
    }, 1000)

    return () => window.clearInterval(timer)
  }, [room?.phase, room?.currentIndex])

  useEffect(() => {
    if (!room || room.phase !== 'results') return

    fetch(`${API_URL}/api/rooms/${room.code}/results/${participantId}`)
      .then(response => {
        if (!response.ok) throw new Error('Could not load final results')
        return response.json() as Promise<ParticipantResults>
      })
      .then(setResults)
      .catch(reason => setError(reason instanceof Error ? reason.message : 'Could not load final results'))
  }, [room?.phase, room?.code, participantId])

  const createRoom = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return

    setError(null)
    localStorage.setItem('participantName', name.trim())
    const response = await fetch(`${API_URL}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hostName: name.trim(), participantId }),
    })

    const data = await response.json() as { code?: string, error?: string }
    if (!response.ok) {
      setError(data.error ?? 'Could not create room')
      return
    }

    setRoomCode(data.code ?? '')
    setRoom(await fetchRoom(data.code ?? ''))
  }

  const fetchRoom = async (code: string) => {
    const response = await fetch(`${API_URL}/api/rooms/${code}`)
    if (!response.ok) throw new Error('Could not load room')
    return response.json() as Promise<RoomState>
  }

  const joinRoom = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim() || roomCode.trim().length < 4) return

    setError(null)
    localStorage.setItem('participantName', name.trim())
    const code = roomCode.trim().toUpperCase()
    const response = await fetch(`${API_URL}/api/rooms/${code}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim(), participantId }),
    })

    const data = await response.json() as { error?: string }
    if (!response.ok) {
      setError(data.error ?? 'Could not join room')
      return
    }

    setRoom(await fetchRoom(code))
  }

  const startRoom = async () => {
    if (!room) return
    const response = await fetch(`${API_URL}/api/rooms/${room.code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId }),
    })
    if (!response.ok) {
      setError('Only the host can start the game')
    }
  }

  const submitChoice = async () => {
    if (!room || !choice || locked) return

    const question = questions[room.currentIndex]
    if (!question) return

    setLocked(true)
    const endpoint = room.phase === 'answer' ? 'answers' : 'guesses'

    try {
      const response = await fetch(`${API_URL}/api/rooms/${room.code}/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participantId, questionId: question.id, choice }),
      })
      if (!response.ok) throw new Error(room.phase === 'answer' ? 'Could not register answer' : 'Could not register guess')

      if (room.phase === 'guess') {
        const data = await response.json() as { correct: boolean }
        setFeedback(data.correct ? 'Correct guess! +1 point' : 'Not the most popular answer')
      } else {
        setFeedback('Answer recorded')
      }
    } catch (reason) {
      setLocked(false)
      setError(reason instanceof Error ? reason.message : 'Could not submit choice')
    }
  }

  if (loading) return <p>Loading quiz…</p>
  if (error) return <><p className="answer-feedback incorrect">{error}</p><button className="action-button" type="button" onClick={() => setError(null)}>Dismiss</button></>

  if (!room) {
    return (
      <main className="join-screen">
        <h2>{mode === 'join' ? 'Join a room' : 'Create a room'}</h2>
        <div className="mode-switch">
          <button type="button" className={mode === 'join' ? 'active' : ''} onClick={() => setMode('join')}>Join</button>
          <button type="button" className={mode === 'create' ? 'active' : ''} onClick={() => setMode('create')}>Host</button>
        </div>
        <form onSubmit={mode === 'join' ? joinRoom : createRoom}>
          <label>
            Your name
            <input value={name} onChange={event => setName(event.target.value)} maxLength={30} required />
          </label>
          {mode === 'join' && (
            <label>
              Room code
              <input className="room-code-input" value={roomCode} onChange={event => setRoomCode(event.target.value.toUpperCase())} maxLength={6} required />
            </label>
          )}
          <button className="action-button" type="submit">{mode === 'join' ? 'Join room' : 'Create room'}</button>
        </form>
      </main>
    )
  }

  if (room.phase === 'lobby') {
    const isHost = room.hostParticipantId === participantId
    return (
      <main className="lobby">
        <h2>Room {room.code}</h2>
        <p>Share this code or link:</p>
        <code>{`${window.location.origin}${window.location.pathname}?room=${room.code}`}</code>
        <h3>Players ({room.participants.length})</h3>
        <ul className="player-list">
          {room.participants.map(participant => (
            <li key={participant.participantId}>{participant.name}{participant.isHost ? ' · Host' : ''}</li>
          ))}
        </ul>
        {isHost
          ? <button className="action-button" type="button" onClick={() => void startRoom()} disabled={room.participants.length === 0}>Start game</button>
          : <p>Waiting for the host to start…</p>}
      </main>
    )
  }

  if (room.phase === 'results') {
    if (!results) return <p>Calculating room results…</p>

    return (
      <section className="results">
        <h2>Final score</h2>
        <p className="score">{results.score} / {questions.length}</p>
        <ol className="answers-list">
          {results.rounds.map(round => (
            <li key={round.questionId}>
              <div>
                <strong>{round.question}</strong>
                <small>Your answer: {round.answer ?? 'No answer'}</small>
                <small>Your guess: {round.guess ?? 'No guess'} — {round.correct ? 'Correct' : 'Incorrect'}</small>
              </div>
              <div className="percentages">
                {round.choices.map(option => (
                  <span key={option}>{option}: {round.percentages[option] ?? 0}%</span>
                ))}
              </div>
            </li>
          ))}
        </ol>
      </section>
    )
  }

  const question = questions[room.currentIndex]
  if (!question) return <p>Waiting for the next round…</p>

  return (
    <main className="quiz-screen">
      <div className="quiz-meta">
        <p>{room.phase === 'answer' ? 'Answer' : 'Guess the most popular'} · {room.currentIndex + 1}/{questions.length}</p>
        <p className={`timer ${seconds <= 3 ? 'urgent' : ''}`}>{seconds}s</p>
      </div>
      <form onSubmit={(event) => { event.preventDefault(); void submitChoice() }}>
        <Question question={question} choice={choice} onChoiceChange={setChoice} disabled={locked} />
        <button className="action-button submit-button" type="submit" disabled={!choice || locked}>
          {room.phase === 'answer' ? 'Submit answer' : 'Submit guess'}
        </button>
      </form>
      {feedback && <p className="answer-feedback registered">{feedback}</p>}
    </main>
  )
}

export default App
