import { useState, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent } from "@/components/ui/card"
import { Upload, X, FileText } from "lucide-react"
import { Attachment } from "@/data/types"
import { useSupabaseUpload } from "@/hooks/useSupabaseUpload"

interface FileUploaderProps {
  onUpload: (attachment: Attachment) => void
  loading?: boolean
  accept?: string
  maxSizeMB?: number
}

export function FileUploader({ 
  onUpload, 
  loading, 
  accept = "*/*", 
  maxSizeMB = 10 
}: FileUploaderProps) {
  const [isDragOver, setIsDragOver] = useState(false)
  const [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { uploadFiles, uploading } = useSupabaseUpload()

  const handleFileSelect = (files: FileList | null) => {
    if (!files) return
    
    const validFiles = Array.from(files).filter(file => {
      if (file.size > maxSizeMB * 1024 * 1024) {
        alert(`Arquivo ${file.name} é muito grande. Máximo: ${maxSizeMB}MB`)
        return false
      }
      return true
    })
    
    setSelectedFiles(prev => [...prev, ...validFiles])
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(false)
    handleFileSelect(e.dataTransfer.files)
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(true)
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(false)
  }

  const removeFile = (index: number) => {
    setSelectedFiles(files => files.filter((_, i) => i !== index))
  }

  const handleUploadFiles = async () => {
    if (selectedFiles.length === 0) return
    
    const uploadedAttachments = await uploadFiles(selectedFiles)
    
    // Call onUpload for each successfully uploaded attachment
    uploadedAttachments.forEach(attachment => {
      onUpload(attachment)
    })

    setSelectedFiles([])
  }

  return (
    <div className="space-y-4">
      <Button
        type="button"
        variant="outline"
        className={`h-auto min-h-32 w-full flex-col whitespace-normal rounded-lg border-dashed bg-primary/5 px-4 py-6 text-center hover:bg-primary/10 ${isDragOver ? 'border-primary ring-2 ring-primary/15' : ''}`}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onClick={() => fileInputRef.current?.click()}
      >
        <Upload className="!h-6 !w-6" aria-hidden="true" />
        <span>Selecione ou arraste arquivos aqui</span>
        <span className="text-xs font-normal text-muted-foreground">
          Máximo de {maxSizeMB} MB por arquivo
        </span>
      </Button>

      <Input
        ref={fileInputRef}
        type="file"
        multiple
        accept={accept}
        onChange={(e) => handleFileSelect(e.target.files)}
        className="hidden"
      />

      {/* Selected Files */}
      {selectedFiles.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-medium">Arquivos selecionados:</h4>
          {selectedFiles.map((file, index) => (
            <Card key={index}>
              <CardContent className="pt-3 pb-3">
                <div className="flex items-center gap-3">
                  <FileText className="w-4 h-4 text-muted-foreground" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{file.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {Math.round(file.size / 1024)} KB
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    onClick={(e) => {
                      e.stopPropagation()
                      removeFile(index)
                    }}
                  >
                    <X className="w-3 h-3" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
          
          <Button 
            onClick={handleUploadFiles} 
            disabled={loading || uploading || selectedFiles.length === 0}
            className="w-full"
          >
            {(loading || uploading) ? "Enviando..." : `Enviar ${selectedFiles.length} arquivo(s)`}
          </Button>
        </div>
      )}
    </div>
  )
}
