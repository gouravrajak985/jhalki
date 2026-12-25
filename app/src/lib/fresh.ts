import { useFocusEffect } from 'expo-router'
import { useCallback } from 'react'

/** Loads again whenever the screen comes into view, including when going back to it. */
export function useFresh<Q extends { refetch: (options: { cancelRefetch: boolean }) => unknown }>(query: Q): Q {
  const { refetch } = query
  useFocusEffect(
    useCallback(() => {
      refetch({ cancelRefetch: false })
    }, [refetch]),
  )
  return query
}
