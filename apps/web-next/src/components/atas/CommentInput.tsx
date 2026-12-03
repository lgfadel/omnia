import { useState, useRef, useEffect, useCallback } from "react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Input } from "@/components/ui/input"
import { UserRef, Attachment } from "@/data/types"
import { Send, Paperclip, X, Image } from "lucide-react"
import { useAuth } from '@/components/auth/AuthProvider'
import { useSupabaseUpload } from "@/hooks/useSupabaseUpload"
import { generateUserColor, getUserInitials } from "@/lib/userColors"
import { toast } from "@/components/ui/use-toast"

interface CommentInputProps {
  onSubmit: (body: string, attachments?: Attachment[]) => void
  loading?: boolean
}

// Mock current user - in real app this would come from auth context
export function CommentInput({ onSubmit, loading }: CommentInputProps) {
  const { userProfile } = useAuth()
  const [body, setBody] = useState("")
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const { uploadFile, uploading } = useSupabaseUpload()

  const handleSubmit = () => {
    if (body.trim() || attachments.length > 0) {
      onSubmit(body, attachments)
      setBody("")
      setAttachments([])
    }
  }

  const handleCancel = () => {
    setBody("")
    setAttachments([])
  }

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || [])
    
    for (const file of files) {
      const uploadedAttachment = await uploadFile(file)
      if (uploadedAttachment) {
        setAttachments(prev => [...prev, uploadedAttachment])
      }
    }
    
    // Clear the input
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const removeAttachment = (id: string) => {
    setAttachments(prev => prev.filter(att => att.id !== id))
  }

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && e.ctrlKey) {
      e.preventDefault()
      handleSubmit()
    }
  }

  const handlePaste = useCallback(async (e: React.ClipboardEvent) => {
    const items = Array.from(e.clipboardData.items)
    
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault()
        
        const file = item.getAsFile()
        if (file) {
          // Generate a meaningful filename for the pasted image
          const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
          const extension = file.type.split('/')[1] || 'png'
          const filename = `clipboard-image-${timestamp}.${extension}`
          
          // Create a new File object with the proper name
          const namedFile = new File([file], filename, { type: file.type })
          
          toast({
            title: 'Imagem colada',
            description: `Enviando imagem do clipboard: ${filename}`,
          })
          
          const uploadedAttachment = await uploadFile(namedFile)
          if (uploadedAttachment) {
            setAttachments(prev => [...prev, uploadedAttachment])
          }
        }
      }
    }
  }, [uploadFile])

  // Focus management for paste events
  useEffect(() => {
    const textarea = textareaRef.current
    if (textarea) {
      const handleGlobalPaste = (e: ClipboardEvent) => {
        // Only handle paste if the textarea is focused or if no other input is focused
        const activeElement = document.activeElement
        if (activeElement === textarea || 
            (!activeElement || activeElement.tagName === 'BODY')) {
          // Convert to React event format
          const reactEvent = {
            clipboardData: e.clipboardData,
            preventDefault: () => e.preventDefault()
          } as React.ClipboardEvent
          
          handlePaste(reactEvent)
        }
      }
      
      document.addEventListener('paste', handleGlobalPaste)
      return () => document.removeEventListener('paste', handleGlobalPaste)
    }
  }, [handlePaste])

  return (
    <div className="flex gap-3">
      <Avatar className="h-8 w-8 shrink-0">
        <AvatarFallback 
          className="text-xs text-white font-medium"
          style={{ 
            backgroundColor: userProfile?.color && typeof userProfile.color === 'string' && userProfile.color.trim() !== ''
              ? userProfile.color
              : generateUserColor(userProfile?.id, userProfile?.name)
          }}
        >
          {userProfile?.name ? getUserInitials(userProfile.name) : 'U'}
        </AvatarFallback>
      </Avatar>
      
      <div className="min-w-0 flex-1 space-y-2">
        <Textarea
          ref={textareaRef}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={handleKeyPress}
          onPaste={handlePaste}
          placeholder="Adicione um comentário... (Ctrl+V para colar imagens)"
          rows={3}
          disabled={loading}
        />
        
        {/* Attachments */}
        {attachments.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">Anexos:</p>
            <div className="flex flex-wrap gap-2">
              {attachments.map(attachment => {
                const isClipboardImage = attachment.name.startsWith('clipboard-image-')
                const isImage = attachment.mime?.startsWith('image/')
                
                return (
                  <div key={attachment.id} className="flex items-center gap-2 bg-muted rounded-md px-2 py-1 text-xs">
                    {isImage && (
                      <Image className="w-3 h-3 text-blue-500" />
                    )}
                    {isClipboardImage && (
                      <span className="text-blue-600 font-medium">📋</span>
                    )}
                    <span className="truncate max-w-32" title={attachment.name}>
                      {isClipboardImage ? 'Imagem colada' : attachment.name}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-4 w-4 p-0"
                      onClick={() => removeAttachment(attachment.id)}
                    >
                      <X className="w-3 h-3" />
                    </Button>
                  </div>
                )
              })}
            </div>
          </div>
        )}
        
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <p className="hidden text-xs text-muted-foreground sm:block">
              Ctrl+Enter para enviar • Ctrl+V para colar imagens
            </p>
            
            <Input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleFileUpload}
              disabled={loading || uploading}
            />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-9 w-9 shrink-0"
              aria-label="Anexar arquivos ao comentário"
              disabled={loading || uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              <Paperclip aria-hidden="true" />
            </Button>
          </div>
          
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            <Button
              onClick={handleCancel}
              disabled={loading || (!body.trim() && attachments.length === 0)}
              size="sm"
              variant="outline"
            >
              Cancelar
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={(!body.trim() && attachments.length === 0) || loading || uploading}
              size="sm"
            >
              <Send aria-hidden="true" />
              {(loading || uploading) ? "Enviando..." : "Comentar"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
