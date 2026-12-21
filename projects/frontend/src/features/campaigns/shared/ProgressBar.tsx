const PERCENT = 100

interface ProgressBarProps {
  title: string
  percent: number
}

const ProgressBar = ({ title, percent }: ProgressBarProps) => {
  const clamped = Math.min(percent, PERCENT)
  return (
    <div
      role="progressbar"
      aria-label={`Funding progress for ${title}`}
      aria-valuemin={0}
      aria-valuemax={PERCENT}
      aria-valuenow={clamped}
      className="mb-3 h-2 overflow-hidden rounded-full bg-line"
    >
      <div data-testid="progress-fill" className="h-full bg-teal" style={{ width: `${String(clamped)}%` }} />
    </div>
  )
}

export default ProgressBar
