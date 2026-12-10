import sampleQuestions from '../data/questions.json' with { type: 'json' }
import { sequelize, Question } from './models.js'

await sequelize.sync({ force: true })

await Question.bulkCreate(
  sampleQuestions.map(question => ({
    text: question.text,
    choices: question.choices,
  })),
)

console.log(`Seeded ${sampleQuestions.length} questions`)
await sequelize.close()
