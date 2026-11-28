import { notFound } from 'next/navigation'
import { requireProfile } from '@/lib/session'
import { getCoverLetter } from '@/modules/cover-letters/queries'
import { JobWorkspace } from '@/components/job-workspace/job-workspace'
import { CoverLetterView } from './_components/cover-letter-view'

type Props = { params: Promise<{ id: string }> }

/** A letter from the old cover letter editor, read-only (#469). */
export default async function CoverLetterPage({ params }: Props) {
  const [{ id }, { profile }] = await Promise.all([params, requireProfile()])
  const letter = await getCoverLetter(profile.id, id)
  if (!letter) notFound()

  return (
    <JobWorkspace jobId={letter.jobApplicationId} current={{ kind: "cover-letter", id: letter.id }}>
      <CoverLetterView key={letter.id} letter={letter} />
    </JobWorkspace>
  )
}
