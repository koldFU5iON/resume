import { redirect } from 'next/navigation'

type Props = { params: Promise<{ id: string }> }

/** The old cover letter editor's review page was retired (#469): old links open the read-only letter. */
export default async function RetiredCoverLetterReviewPage({ params }: Props) {
  const { id } = await params
  redirect(`/dashboard/cover-letters/${encodeURIComponent(id)}`)
}
