import { useEffect, useState } from 'react'
import { api } from './lib/api'

export function App() {
  const [version, setVersion] = useState('')

  useEffect(() => {
    api.getAppInfo().then((info) => setVersion(info.version))
  }, [])

  return (
    <main className="flex h-full items-center justify-center text-neutral-500">
      <p>Minlay {version}</p>
    </main>
  )
}
