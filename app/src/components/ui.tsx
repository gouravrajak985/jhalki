import { LinearGradient } from 'expo-linear-gradient'
import { router } from 'expo-router'
import type { ReactNode } from 'react'
import {
  ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type StyleProp, type TextInputProps, type TextProps, type ViewStyle,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { colors, DISPLAY, space } from '../lib/theme'
import { Icon, type IconName } from './Icon'

export type { IconName }

const sizes = {
  /** Capitals in the poster typeface. */
  display: { fontFamily: DISPLAY, fontSize: 40, lineHeight: 48, letterSpacing: -0.6, textTransform: 'uppercase' },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '700', letterSpacing: -0.8 },
  heading: { fontSize: 20, lineHeight: 26, fontWeight: '700', letterSpacing: -0.6 },
  body: { fontSize: 15, lineHeight: 22 },
  small: { fontSize: 13.5, lineHeight: 19 },
} as const

export function Txt({ size = 'body', muted, style, ...props }: TextProps & { size?: keyof typeof sizes; muted?: boolean }) {
  return <Text {...props} style={[sizes[size], { color: muted ? colors.muted : colors.text }, style]} />
}

export function Button(props: {
  label: string
  onPress: () => void
  icon?: IconName
  iconAfter?: IconName
  /** Drawn in place of the icon. */
  mark?: ReactNode
  kind?: 'primary' | 'secondary' | 'danger'
  small?: boolean
  busy?: boolean
  disabled?: boolean
  style?: StyleProp<ViewStyle>
}) {
  const { kind = 'primary', small } = props
  const color = kind === 'danger' ? colors.danger : colors.text
  const off = props.busy || props.disabled
  return (
    <Pressable
      accessibilityRole="button"
      aria-disabled={!!off}
      aria-busy={!!props.busy}
      disabled={off}
      hitSlop={small ? 6 : 0}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.button,
        small && styles.smallButton,
        kind === 'primary' ? styles.primary : styles.ghost,
        kind === 'danger' && { borderColor: 'rgba(255,129,120,0.55)' },
        { opacity: props.disabled ? 0.45 : pressed ? 0.75 : 1 },
        props.style,
      ]}
    >
      {props.busy ? (
        <ActivityIndicator color={color} />
      ) : (
        <>
          {props.mark ?? (props.icon && <Icon name={props.icon} size={small ? 16 : 20} color={color} />)}
          <Text numberOfLines={1} style={{ color, fontSize: small ? 13.5 : 15, fontWeight: '600', flexShrink: 1 }}>{props.label}</Text>
          {props.iconAfter && <Icon name={props.iconAfter} size={small ? 16 : 20} color={color} />}
        </>
      )}
    </Pressable>
  )
}

/** Round button. `bare` has no circle, for use inside lists. */
export function IconButton(props: { icon: IconName; label: string; onPress: () => void; dot?: boolean; bare?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      hitSlop={props.bare ? 2 : 5}
      onPress={props.onPress}
      style={({ pressed }) => [styles.round, !props.bare && styles.disc, pressed && { opacity: 0.6 }]}
    >
      <Icon name={props.icon} size={props.bare ? 19 : 21} color={props.bare ? colors.muted : colors.text} />
      {props.dot && <View style={[styles.dot, { position: 'absolute', top: 0, right: 4 }]} />}
    </Pressable>
  )
}

export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      aria-selected={selected}
      hitSlop={4}
      onPress={onPress}
      style={[styles.chip, selected && { backgroundColor: colors.violet, borderColor: colors.violet }]}
    >
      <Text style={{ color: colors.text, fontWeight: '600', fontSize: 14 }}>{label}</Text>
    </Pressable>
  )
}

export const Tag = ({ children, color = colors.text }: { children: ReactNode; color?: string }) => (
  <View style={styles.tag}>
    <Text style={{ color, fontSize: 13, lineHeight: 17, fontWeight: '500' }}>{children}</Text>
  </View>
)
export const Tags = ({ items }: { items: string[] }) => (
  <View style={styles.tags}>{items.map((t) => <Tag key={t}>{t}</Tag>)}</View>
)
export const Dot = () => <View accessibilityLabel="New" style={styles.dot} />

export const Logo = ({ size = 36 }: { size?: number }) => (
  <LinearGradient
    colors={['#F3EBFF', '#5948EB', '#689EFF']}
    locations={[0, 0.5, 1]}
    start={{ x: 0, y: 0.2 }}
    end={{ x: 1, y: 0.8 }}
    style={{ width: size, height: size, borderRadius: size * 0.32, alignItems: 'center', justifyContent: 'center' }}
  >
    <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: size * 0.62, lineHeight: size * 0.8 }}>J</Text>
  </LinearGradient>
)

export const goBack = () => (router.canGoBack() ? router.back() : router.replace('/'))

export function Header({ title, back, right }: { title: string; back?: boolean; right?: ReactNode }) {
  const insets = useSafeAreaInsets()
  return (
    <View style={{ backgroundColor: colors.slate, paddingTop: insets.top }}>
      <View style={styles.header}>
        {back && <IconButton icon="back" label="Back" onPress={goBack} />}
        <Txt size="title" numberOfLines={1} accessibilityRole="header" style={{ flex: 1 }}>{title}</Txt>
        {right}
      </View>
    </View>
  )
}

/** Floats over artwork in place of the header bar. */
export function OverHeader({ logo }: { logo?: boolean }) {
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.over, { top: insets.top + 12 }]}>
      <IconButton icon="back" label="Back" onPress={goBack} />
      {logo && <Logo />}
    </View>
  )
}

/** A line in a list: picture, up to three lines of text, and something on the right. */
export function Row(props: {
  left?: ReactNode
  title: string
  dot?: boolean
  lines?: (string | null | undefined | false)[]
  /** Under the text. */
  below?: ReactNode
  right?: ReactNode
  label?: string
  onPress?: () => void
}) {
  return (
    <Pressable
      accessibilityRole={props.onPress ? 'button' : undefined}
      accessibilityLabel={props.label}
      disabled={!props.onPress}
      onPress={props.onPress}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.65 }]}
    >
      {props.left}
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Txt numberOfLines={2} style={{ fontWeight: '600', flexShrink: 1 }}>{props.title}</Txt>
          {props.dot && <Dot />}
        </View>
        {props.lines?.map((line, i) => line && <Txt key={i} size="small" muted numberOfLines={3}>{line}</Txt>)}
        {props.below}
      </View>
      {props.right}
    </Pressable>
  )
}

/** A line that opens another page. */
export const LinkRow = (props: { icon: IconName; title: string; note?: ReactNode; label?: string; onPress: () => void }) => (
  <Row
    left={<Icon name={props.icon} />}
    title={props.title}
    label={props.label}
    onPress={props.onPress}
    right={
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        {typeof props.note === 'string' ? <Txt style={{ fontVariant: ['tabular-nums'] }}>{props.note}</Txt> : props.note}
        <Icon name="next" size={18} />
      </View>
    }
  />
)

/** The violet panel. For the one thing on a page that deserves it. */
export const Glass = ({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) => (
  <LinearGradient colors={['#382D65', '#15131F']} start={{ x: 0, y: 0 }} end={{ x: 0.8, y: 0.95 }} style={[styles.glass, style]}>
    {children}
  </LinearGradient>
)

/** A message from the other side: a colour bar and text, without a box. */
export const Note = ({ color, title, children }: { color: string; title: string; children?: ReactNode }) => (
  <View style={{ borderLeftWidth: 3, borderLeftColor: color, paddingLeft: 14, gap: space.xs }}>
    <Txt style={{ fontWeight: '700', color }}>{title}</Txt>
    {typeof children === 'string' ? <Txt style={{ color: colors.soft }}>{children}</Txt> : children}
  </View>
)

export function Message(props: { icon: IconName; title: string; body?: string; action?: ReactNode }) {
  return (
    <View style={styles.message}>
      <Icon name={props.icon} size={32} />
      <Txt size="heading" style={{ textAlign: 'center' }}>{props.title}</Txt>
      {props.body && <Txt style={{ textAlign: 'center', color: colors.soft, maxWidth: 320 }}>{props.body}</Txt>}
      {props.action}
    </View>
  )
}

export const Loading = () => (
  <View style={styles.message}>
    <ActivityIndicator size="large" color={colors.lilac} accessibilityLabel="Loading" />
  </View>
)

export const LoadError = ({ error, retry }: { error: Error; retry: () => void }) => (
  <Message
    icon="offline"
    title="Could not load this"
    body={error.message}
    action={<Button label="Try again" kind="secondary" onPress={retry} />}
  />
)

/** A scrolling page whose fields stay above the keyboard. */
export function FormPage({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  const insets = useSafeAreaInsets()
  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top + 64} style={{ flex: 1 }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: space.md, paddingBottom: (footer ? 0 : insets.bottom) + space.xl, gap: space.lg, width: '100%', maxWidth: 640, alignSelf: 'center' }}
      >
        {children}
      </ScrollView>
      {footer && <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>{footer}</View>}
    </KeyboardAvoidingView>
  )
}

export function Field({ label, hint, style, ...props }: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={{ gap: space.sm }}>
      <Txt style={{ fontWeight: '600' }}>{label}</Txt>
      <TextInput accessibilityLabel={label} placeholderTextColor="#8E8E9C" {...props} style={[styles.input, style]} />
      {hint && <Txt size="small" muted>{hint}</Txt>}
    </View>
  )
}

export function SearchField({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return (
    <View style={styles.search}>
      <Icon name="search" />
      <TextInput
        accessibilityLabel="Search"
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor="#8E8E9C"
        autoCorrect={false}
        autoCapitalize="none"
        maxLength={100}
        returnKeyType="search"
        style={{ flex: 1, minWidth: 0, minHeight: 50, color: colors.text, fontSize: 16, outlineWidth: 0 }}
      />
      {value !== '' && <IconButton bare icon="close" label="Clear search" onPress={() => onChange('')} />}
    </View>
  )
}

export function Choice(props: { label: string; options: readonly string[]; value: string | null; onChange: (value: string) => void }) {
  return (
    <View style={{ gap: 10 }}>
      <Txt style={{ fontWeight: '600' }}>{props.label}</Txt>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {props.options.map((o) => <Chip key={o} label={o} selected={o === props.value} onPress={() => props.onChange(o)} />)}
      </View>
    </View>
  )
}

export function Check({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      aria-checked={value}
      accessibilityLabel={label}
      onPress={() => onChange(!value)}
      style={{ flexDirection: 'row', gap: 12, minHeight: 48, alignItems: 'center' }}
    >
      <View style={[styles.box, value && { backgroundColor: colors.violet, borderColor: colors.violet }]}>
        {value && <Icon name="check" size={16} />}
      </View>
      <Txt style={{ flex: 1 }}>{label}</Txt>
    </Pressable>
  )
}

export const ErrorText = ({ children }: { children?: string | null }) =>
  children ? <Txt accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{children}</Txt> : null

const styles = StyleSheet.create({
  button: { minHeight: 48, paddingHorizontal: 20, borderRadius: 50, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  smallButton: { minHeight: 36, paddingHorizontal: 14 },
  primary: { backgroundColor: colors.violet, borderColor: colors.violet },
  ghost: { backgroundColor: 'rgba(255,255,255,0.07)', borderColor: 'rgba(255,255,255,0.31)' },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  disc: { backgroundColor: 'rgba(70,70,84,0.55)' },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#9885FF' },
  chip: { minHeight: 38, paddingHorizontal: 14, borderRadius: 30, borderWidth: 1, borderColor: 'rgba(255,255,255,0.13)', backgroundColor: 'rgba(255,255,255,0.09)', justifyContent: 'center' },
  tag: { borderRadius: 100, borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)', backgroundColor: 'rgba(60,60,72,0.6)', paddingHorizontal: 11, paddingVertical: 4 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  header: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: space.md },
  over: { position: 'absolute', left: space.md, right: space.md, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', pointerEvents: 'box-none' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 13, minHeight: 56, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(255,255,255,0.2)' },
  glass: { borderRadius: 20, borderWidth: 1, borderColor: 'rgba(255,255,255,0.11)', overflow: 'hidden' },
  message: { flexGrow: 1, minHeight: 240, alignItems: 'center', justifyContent: 'center', gap: 14, padding: space.lg },
  footer: { borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.nav, paddingTop: 12, paddingHorizontal: space.md },
  input: { minHeight: 50, borderRadius: 15, borderWidth: 1, borderColor: 'rgba(255,255,255,0.13)', paddingHorizontal: 14, paddingVertical: 12, backgroundColor: colors.field, color: colors.text, fontSize: 16 },
  search: { minHeight: 52, borderRadius: 15, borderWidth: 1, borderColor: 'rgba(255,255,255,0.13)', backgroundColor: colors.field, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 14, paddingRight: 6 },
  box: { width: 24, height: 24, borderRadius: 7, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.45)', alignItems: 'center', justifyContent: 'center' },
})
